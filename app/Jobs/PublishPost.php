<?php

namespace App\Jobs;

use App\Models\ContentItem;
use App\Models\PublishJob;
use App\Services\AiPolicyService;
use App\Services\ContentService;
use App\Services\Publishing\PublishManager;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use Illuminate\Support\Facades\DB;
use Throwable;

/**
 * Publishes one scheduled post. It is queued with a delay until scheduled_at, so the normal queue worker
 * (php artisan queue:work) is all that is needed. Safe to run twice: only a pending job is claimed.
 * $force = true skips the time check ("publish now").
 */
class PublishPost implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    public int $tries = 1;
    public int $timeout = 120;

    /** A failed attempt is tried again (after 1 minute, then 2) before the post is marked as failed. */
    private const MAX_ATTEMPTS = 3;

    public function __construct(public int $publishJobId, public bool $force = false)
    {
    }

    public function handle(PublishManager $manager): void
    {
        $claim = PublishJob::withoutGlobalScopes()->whereKey($this->publishJobId)->where('status', 'pending');
        if (! $this->force) {
            // A reschedule queues a new job; an old one that wakes up too early does nothing.
            $claim->where('scheduled_at', '<=', now()->addSeconds(5));
        }
        if (! $claim->update(['status' => 'publishing'])) {
            return;
        }

        $job = PublishJob::withoutGlobalScopes()->with('content')->findOrFail($this->publishJobId);
        $content = $job->content;

        try {
            $result = $manager->provider()->publish($job);

            DB::transaction(function () use ($job, $result) {
                $job->forceFill([
                    'status' => 'published', 'published_at' => now(), 'last_error' => null,
                    'external_post_id' => $result['external_post_id'] ?? null, 'attempts' => $job->attempts + 1,
                ])->save();
                ContentItem::withoutGlobalScopes()->whereKey($job->content_id)->update(['status' => 'published', 'published_at' => now()]);
            });

            ContentService::notify($job->company_id, ContentService::managerIds($job->company_id), 'post_published',
                'Post published: '.($content->title ?? "#{$job->content_id}"), PublishManager::name() === 'simulation' ? 'Simulation: nothing was sent to the platform.' : null,
                ['content_id' => $job->content_id, 'publish_job_id' => $job->id]);
        } catch (Throwable $e) {
            $attempts = $job->attempts + 1;
            $message = self::redact($e->getMessage());
            $error = mb_substr($message, 0, 1000);

            // Automatic retry: put the job back to pending and wake the worker again shortly
            if ($attempts < self::MAX_ATTEMPTS) {
                $job->forceFill(['status' => 'pending', 'last_error' => $error, 'attempts' => $attempts])->save();
                self::dispatch($job->id, true)->delay(now()->addMinutes($attempts));

                return;
            }

            $job->forceFill(['status' => 'failed', 'last_error' => $error, 'attempts' => $attempts])->save();
            ContentItem::withoutGlobalScopes()->whereKey($job->content_id)->update(['status' => 'failed']);

            // Escalation: the person chosen in the client's AI policy is told too (else only the managers)
            $recipients = ContentService::managerIds($job->company_id);
            $policy = AiPolicyService::effective($job->company_id, $content->client_id ?? null);
            if (! empty($policy['escalate_to_user_id'])) {
                $recipients[] = (int) $policy['escalate_to_user_id'];
            }

            ContentService::notify($job->company_id, $recipients, 'failure',
                'Publishing failed: '.($content->title ?? "#{$job->content_id}"), mb_substr($message, 0, 300),
                ['content_id' => $job->content_id, 'publish_job_id' => $job->id]);
        }
    }

    /** Error texts from the platform can contain the full request URL: never store or show a token. */
    public static function redact(string $text): string
    {
        return preg_replace('/(access_token|client_secret|token)=[^&\s"\')]+/i', '$1=***', $text) ?? $text;
    }
}
