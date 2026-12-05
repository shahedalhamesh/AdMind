<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Jobs\RunAgentRequest;
use App\Models\AgentRun;
use App\Models\Campaign;
use App\Models\Client;
use App\Models\Recommendation;
use App\Models\Task;
use App\Models\User;
use App\Services\ContentService;
use App\Services\ReportService;
use Carbon\Carbon;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

/**
 * The AI reads a client's performance numbers and proposes next actions.
 * A person accepts one (it becomes a task) or dismisses it.
 *
 * Stored in the existing table: `recommendation` is the text, `based_on` holds
 * {title, reason, priority, period, agent_run_id, task_id}.
 */
class RecommendationController extends Controller
{
    /** Filters: client_id (required), status (new|accepted|dismissed). */
    public function index(Request $request): JsonResponse
    {
        $request->validate(['client_id' => ['required', 'integer']]);
        $client = Client::findOrFail($request->query('client_id'));

        $query = Recommendation::where('client_id', $client->id)->orderByDesc('id');
        if ($request->filled('status')) {
            $query->where('status', $request->query('status'));
        }

        return response()->json($query->paginate(min((int) $request->query('per_page', 20), 100)));
    }

    /**
     * Ask the AI for recommendations. Body: client_id, days (7 to 180, default 30), language (default English).
     * Returns 202 + agent_run_id (poll GET /agent/runs/{id}). Open (new) recommendations of an earlier run are replaced.
     */
    public function generate(Request $request): JsonResponse
    {
        $data = $request->validate([
            'client_id' => ['required', 'integer'],
            'days' => ['nullable', 'integer', 'min:7', 'max:180'],
            'language' => ['nullable', 'string', 'max:40'],
        ]);
        $client = Client::findOrFail($data['client_id']);
        $days = $data['days'] ?? 30;
        $language = $data['language'] ?? 'English';

        $to = Carbon::today();
        $from = $to->copy()->subDays($days - 1);
        $report = ReportService::clientReport($client, $from, $to);
        abort_unless($report['has_metrics'], 422, 'There are no performance numbers for this client in this period.');

        $decided = Recommendation::where('client_id', $client->id)->whereIn('status', ['accepted', 'dismissed'])
            ->orderByDesc('id')->limit(15)->get()
            ->map(fn ($r) => '- ' . ($r->based_on['title'] ?? Str::limit($r->recommendation, 80)) . " ({$r->status})")->implode("\n");
        $decidedNote = $decided === '' ? '' :
            "These recommendations were already decided. Do NOT repeat them or anything that means the same:\n{$decided}\n";

        $numbers = json_encode([
            'period' => $report['period'], 'totals' => $report['totals'], 'by_platform' => $report['by_platform'],
            'published_count' => $report['content']['published_count'], 'top_content' => $report['content']['top'],
            'goals' => $report['goals'], 'campaigns' => $report['campaigns'],
        ], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);

        $message = "You are the analytics advisor of a marketing agency. Client: \"{$client->name}\".\n"
            . "Below are the client's real performance numbers for the last {$days} days (JSON). Write in {$language}.\n"
            . "Give 3 to 5 concrete recommendations the team can act on next (what to post, change, stop or test).\n"
            . "Base every recommendation ONLY on these numbers and the client's known profile; never invent numbers.\n"
            . "Reply with ONLY a JSON object, no other text, in exactly this shape:\n"
            . '{"recommendations": [{"title": "short action title", "recommendation": "what to do, 1 to 3 sentences", '
            . '"reason": "which numbers support it", "priority": "low|medium|high"}]}' . "\n"
            . $decidedNote
            . "Numbers:\n{$numbers}";

        $run = AgentRun::forceCreate([
            'company_id' => $client->company_id,
            'client_id' => $client->id,
            'agent' => 'analytics',
            'status' => 'running',
            'input' => ['mode' => 'recommend', 'message' => $message, 'language' => $language,
                'period' => $report['period']],
            'started_at' => now(),
        ]);

        RunAgentRequest::dispatch($run->id);

        return response()->json(['agent_run_id' => $run->id, 'status' => 'running'], 202);
    }

    /**
     * Accept: creates a task from the recommendation (source "agent").
     * Body (all optional): assignee_user_id or assignee_agent, due_at, priority, title.
     */
    public function accept(Request $request, int $id): JsonResponse
    {
        $rec = Recommendation::findOrFail($id);
        abort_unless($rec->status === 'new', 422, 'This recommendation was already decided.');

        $data = $request->validate([
            'assignee_user_id' => ['nullable', 'integer'],
            'assignee_agent' => ['nullable', Rule::in(['main', 'client', 'content', 'campaign', 'analytics'])],
            'due_at' => ['nullable', 'date'],
            'priority' => ['nullable', Rule::in(['low', 'medium', 'high', 'urgent'])],
            'title' => ['nullable', 'string', 'max:255'],
        ]);
        if (! empty($data['assignee_user_id']) && ! empty($data['assignee_agent'])) {
            throw ValidationException::withMessages(['assignee_user_id' => 'Assign the task to a person or to an agent, not both.']);
        }
        if (! empty($data['assignee_user_id'])) {
            User::where('company_id', $rec->company_id)->whereNull('client_id')->where('status', 'active')
                ->findOrFail($data['assignee_user_id']);
        }

        $info = $rec->based_on ?? [];
        $task = DB::transaction(function () use ($rec, $data, $info, $request) {
            $task = Task::forceCreate([
                'company_id' => $rec->company_id,
                'client_id' => $rec->client_id,
                'title' => $data['title'] ?? Str::limit($info['title'] ?? $rec->recommendation, 120),
                'description' => $rec->recommendation . (empty($info['reason']) ? '' : "\n\nWhy: {$info['reason']}"),
                'type' => 'general',
                'source' => 'agent',
                'priority' => $data['priority'] ?? (in_array($info['priority'] ?? null, ['low', 'medium', 'high'], true) ? $info['priority'] : 'medium'),
                'status' => 'new',
                'due_at' => $data['due_at'] ?? null,
                'assignee_type' => ! empty($data['assignee_agent']) ? 'agent' : 'user',
                'assignee_user_id' => $data['assignee_user_id'] ?? null,
                'assignee_agent' => $data['assignee_agent'] ?? null,
                'created_by_type' => 'user',
                'created_by_id' => $request->user()->id,
            ]);
            $rec->forceFill(['status' => 'accepted', 'based_on' => array_merge($info, ['task_id' => $task->id])])->save();

            return $task;
        });

        if ($task->assignee_user_id && (int) $task->assignee_user_id !== $request->user()->id) {
            ContentService::notify((int) $task->company_id, [(int) $task->assignee_user_id], 'task_assigned',
                "New task: {$task->title}", $task->due_at ? 'Due ' . $task->due_at->toDateString() : null,
                ['task_id' => $task->id]);
        }

        return response()->json(['recommendation' => $rec->fresh(), 'task' => $task], 201);
    }

    /**
     * UC-43: apply an accepted recommendation to one of the client's campaigns. A manager decides here
     * (permission tasks.assign), nothing is changed by the AI on its own.
     * Body: campaign_id (required) and at least one change: budget, channels[], ends_on, status. Optional: note.
     * Only an accepted recommendation that was not applied yet. Returns the campaign and the recommendation.
     */
    public function apply(Request $request, int $id): JsonResponse
    {
        abort_unless($request->user()->hasPermission('tasks.assign'), 403, 'Only a manager can apply a recommendation to a campaign.');

        $rec = Recommendation::findOrFail($id);
        abort_unless($rec->status === 'accepted', 422, 'Accept the recommendation first.');
        abort_if(! empty(($rec->based_on ?? [])['applied']), 422, 'This recommendation was already applied to a campaign.');

        $data = $request->validate([
            'campaign_id' => ['required', 'integer'],
            'budget' => ['sometimes', 'numeric', 'min:0'],
            'channels' => ['sometimes', 'array', 'min:1'],
            'channels.*' => [Rule::in(['instagram', 'facebook', 'tiktok', 'x', 'linkedin', 'snapchat'])],
            'ends_on' => ['sometimes', 'nullable', 'date'],
            'status' => ['sometimes', Rule::in(['draft', 'planned', 'active', 'paused', 'completed'])],
            'note' => ['nullable', 'string', 'max:500'],
        ]);

        $campaign = Campaign::findOrFail($data['campaign_id']);
        abort_unless((int) $campaign->client_id === (int) $rec->client_id, 422, 'This campaign belongs to another client.');

        $changes = collect($data)->only(['budget', 'channels', 'ends_on', 'status'])->all();
        if ($changes === []) {
            throw ValidationException::withMessages(['budget' => 'Send at least one change: budget, channels, ends_on or status.']);
        }
        if (isset($changes['budget']) && (float) $changes['budget'] < (float) $campaign->spent) {
            throw ValidationException::withMessages(['budget' => 'The budget cannot be lower than what was already spent.']);
        }
        $ends = array_key_exists('ends_on', $changes) ? $changes['ends_on'] : $campaign->ends_on;
        if ($campaign->starts_on && $ends && strtotime((string) $ends) < strtotime((string) $campaign->starts_on)) {
            throw ValidationException::withMessages(['ends_on' => 'The end date cannot be before the start date.']);
        }

        $before = collect($changes)->mapWithKeys(fn ($v, $k) => [$k => $campaign->{$k}])->all();

        DB::transaction(function () use ($campaign, $rec, $changes, $before, $data, $request) {
            $campaign->forceFill($changes)->save();
            $rec->forceFill(['based_on' => array_merge($rec->based_on ?? [], ['applied' => [
                'campaign_id' => $campaign->id,
                'campaign_name' => $campaign->name,
                'by_user_id' => $request->user()->id,
                'at' => now()->toIso8601String(),
                'before' => $before,
                'after' => $changes,
                'note' => $data['note'] ?? null,
            ]])])->save();
        });

        return response()->json(['campaign' => $campaign->fresh(), 'recommendation' => $rec->fresh()]);
    }

    public function dismiss(int $id): JsonResponse
    {
        $rec = Recommendation::findOrFail($id);
        abort_unless($rec->status === 'new', 422, 'This recommendation was already decided.');
        $rec->forceFill(['status' => 'dismissed'])->save();

        return response()->json($rec);
    }
}
