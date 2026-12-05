<?php

namespace App\Console\Commands;

use App\Models\ContentItem;
use App\Models\PerformanceMetric;
use App\Models\PublishJob;
use App\Services\Publishing\PublishManager;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\Http;
use RuntimeException;

/**
 * Pulls the numbers of posts published on Instagram (last 30 days) from the Instagram API and stores them
 * in performance_metrics, one value per post, metric and day, so the reports and the AI recommendations
 * use real results. The same table can still be filled by hand (POST /api/metrics).
 *
 *   likes, comments            basic fields of the post
 *   reach, saved, shares,      insights (need the instagram_manage_insights permission on the token;
 *   views, total_interactions  a metric Instagram refuses for this post is skipped, the others are kept)
 *
 * Needs PUBLISH_PROVIDER=meta. Manual run: php artisan admind:collect-metrics [--client=ID]
 */
class CollectMetrics extends Command
{
    protected $signature = 'admind:collect-metrics {--client= : Only the posts of this client id}';

    protected $description = 'Collect Instagram performance numbers for published posts';

    private const INSIGHTS = ['reach', 'saved', 'shares', 'views', 'total_interactions'];

    public function handle(): int
    {
        if (PublishManager::name() !== 'meta') {
            $this->warn('Collecting real numbers needs PUBLISH_PROVIDER=meta (now: '.PublishManager::name().'). Nothing was collected.');

            return self::FAILURE;
        }

        $cfg = config('publishing.meta');
        if (empty($cfg['access_token'])) {
            $this->error('META_IG_ACCESS_TOKEN is missing in .env.');

            return self::FAILURE;
        }

        $jobs = PublishJob::withoutGlobalScopes()
            ->where('status', 'published')->whereNotNull('external_post_id')
            ->where('published_at', '>=', now()->subDays(30))
            ->get();

        $posts = 0;
        $saved = 0;
        $skipped = [];

        foreach ($jobs as $job) {
            $content = ContentItem::withoutGlobalScopes()->find($job->content_id);
            if (! $content || $content->platform !== 'instagram') {
                continue;
            }
            if ($this->option('client') && (int) $this->option('client') !== (int) $content->client_id) {
                continue;
            }

            try {
                $values = $this->fetch((string) $job->external_post_id, $cfg, $skipped);
            } catch (RuntimeException $e) {
                $this->warn("Post #{$content->id}: ".$e->getMessage());

                continue;
            }

            foreach ($values as $metric => $value) {
                $this->store($content, $metric, $value);
                $saved++;
            }
            $posts++;
        }

        foreach (array_unique($skipped) as $why) {
            $this->warn('Skipped: '.$why);
        }
        $this->info("Posts checked: {$posts}. Numbers saved: {$saved}.");

        return self::SUCCESS;
    }

    /** @return array<string,float> metric name => value for one post */
    private function fetch(string $mediaId, array $cfg, array &$skipped): array
    {
        $values = [];

        $basic = $this->get($cfg, $mediaId, ['fields' => 'like_count,comments_count']);
        if (isset($basic['like_count'])) {
            $values['likes'] = (float) $basic['like_count'];
        }
        if (isset($basic['comments_count'])) {
            $values['comments'] = (float) $basic['comments_count'];
        }

        foreach (self::INSIGHTS as $metric) {
            try {
                $r = $this->get($cfg, "{$mediaId}/insights", ['metric' => $metric]);
                $value = $r['data'][0]['values'][0]['value'] ?? $r['data'][0]['total_value']['value'] ?? null;
                if (is_numeric($value)) {
                    $values[$metric] = (float) $value;
                }
            } catch (RuntimeException $e) {
                $skipped[] = "{$metric}: ".$e->getMessage();
            }
        }

        return $values;
    }

    /** Same post + metric + day again replaces the value (like the manual endpoint). */
    private function store(ContentItem $content, string $metric, float $value): void
    {
        $today = now()->toDateString();
        $row = PerformanceMetric::withoutGlobalScopes()
            ->where('client_id', $content->client_id)->where('subject_type', 'content')->where('subject_id', $content->id)
            ->where('platform', 'instagram')->where('metric', $metric)->whereDate('metric_date', $today)->first();

        $fields = ['value' => $value, 'collected_at' => now(), 'is_stale' => false];
        if ($row) {
            $row->forceFill($fields)->save();

            return;
        }
        PerformanceMetric::forceCreate($fields + [
            'company_id' => $content->company_id,
            'client_id' => $content->client_id,
            'subject_type' => 'content',
            'subject_id' => $content->id,
            'platform' => 'instagram',
            'metric' => $metric,
            'metric_date' => $today,
        ]);
    }

    private function get(array $cfg, string $path, array $params): array
    {
        $url = rtrim($cfg['graph_host'], '/')."/{$cfg['graph_version']}/".ltrim($path, '/');
        $response = Http::timeout(30)->get($url, $params + ['access_token' => $cfg['access_token']]);

        if ($response->failed()) {
            $msg = $response->json('error.message') ?? $response->body();
            // never print the token
            throw new RuntimeException(str_replace((string) $cfg['access_token'], '***', mb_substr((string) $msg, 0, 200)));
        }

        return $response->json() ?? [];
    }
}
