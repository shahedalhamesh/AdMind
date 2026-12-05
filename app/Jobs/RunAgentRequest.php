<?php

namespace App\Jobs;

use App\Models\AgentRun;
use App\Models\AgentRunStep;
use App\Models\Client;
use App\Models\KnowledgeItem;
use App\Models\ContentItem;
use App\Models\Meeting;
use App\Models\MeetingActionItem;
use App\Models\Recommendation;
use App\Models\Message;
use App\Models\User;
use App\Models\Task;
use App\Services\AiService;
use App\Services\ContentService;
use Carbon\Carbon;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Bus\Dispatchable;
use Illuminate\Queue\InteractsWithQueue;
use Illuminate\Queue\SerializesModels;
use Illuminate\Support\Facades\DB;
use Throwable;

/**
 * Runs one agent request in the background (the crew takes minutes) and
 * stores the result in agent_runs. Start the worker with:
 *   php artisan queue:work --timeout=900
 *
 * Modes: chat, run (free requests), task (AI does a task and creates a content draft),
 * revise (AI rewrites a content item following the employee's notes).
 */
class RunAgentRequest implements ShouldQueue
{
    use Dispatchable, InteractsWithQueue, Queueable, SerializesModels;

    // Never run twice by itself: each run costs model quota.
    public int $tries = 1;
    public int $timeout = 900;

    public function __construct(public int $agentRunId)
    {
    }

    public function handle(AiService $ai): void
    {
        $run = AgentRun::findOrFail($this->agentRunId);
        $input = $run->input;
        $mode = $input['mode'] ?? 'run';
        $language = $input['language'] ?? 'English';

        if ($mode === 'chat') {
            $conversationId = $run->conversation_id ? (string) $run->conversation_id : null;
            $result = $ai->chat($run->company_id, $run->client_id, $input['message'], $conversationId, $language, $run->id);
        } else {
            $result = $ai->run($run->company_id, $run->client_id, $input['message'], $language, $run->id);
        }

        $verification = $result['verification'] ?? null;
        if (! in_array($verification, ['ok', 'corrected', 'skipped', 'failed'], true)) {
            $verification = null;
        }

        $run->forceFill([
            'status' => 'succeeded',
            'output' => $result['result'] ?? '',
            'episode_id' => $result['episode_id'] ?? null,
            'verification_status' => $verification,
            'original_output' => $result['original'] ?? null,
            'finished_at' => now(),
        ])->save();

        $this->storeEvents($run, $ai);

        if ($run->conversation_id) {
            Message::forceCreate([
                'company_id' => $run->company_id,
                'conversation_id' => $run->conversation_id,
                'sender_type' => 'agent',
                'sender_agent' => $run->agent,
                'content' => $result['result'] ?? '',
                'meta' => [
                    'agent_run_id' => $run->id,
                    'episode_id' => $result['episode_id'] ?? null,
                    'verification' => $verification,
                ],
            ]);
        }

        if ($mode === 'task') {
            $this->afterTask($run);
        } elseif ($mode === 'revise') {
            $this->afterRevision($run);
        } elseif ($mode === 'meeting') {
            $this->afterMeeting($run);
        } elseif ($mode === 'recommend') {
            $this->afterRecommend($run);
        }
    }

    /**
     * Keep the progress events of the run (Agent Started, Tool Execution Completed...) in agent_run_steps,
     * so they can still be shown after the AI service forgets them. Never breaks the run.
     */
    private function storeEvents(AgentRun $run, AiService $ai): void
    {
        try {
            if (AgentRunStep::where('agent_run_id', $run->id)->exists()) {
                return;
            }
            $events = (array) ($ai->runEvents($run->company_id, $run->id)['events'] ?? []);
            foreach ($events as $e) {
                $time = isset($e['time']) ? Carbon::parse($e['time']) : now();
                AgentRunStep::forceCreate([
                    'company_id' => $run->company_id,
                    'agent_run_id' => $run->id,
                    'step_order' => (int) ($e['n'] ?? 0),
                    'agent' => $e['agent'] ?? 'system',
                    'delegated_by' => null,
                    'action' => (string) ($e['label'] ?? $e['type'] ?? 'event'),
                    'output' => $e['detail'] ?? null,
                    'status' => 'succeeded',
                    'started_at' => $time,
                    'finished_at' => $time,
                ]);
            }
        } catch (Throwable) {
            // progress is optional
        }
    }

    /** The AI finished a task: create the content draft and tell the reviewer. */
    private function afterTask(AgentRun $run): void
    {
        $task = Task::findOrFail($run->task_id);
        $client = Client::find($run->client_id);
        $reviewers = ContentService::reviewerIds($run->company_id, $client);
        $text = trim((string) $run->output);

        if (ContentService::isNoteToEmployee($text)) {
            $task->forceFill(['status' => 'waiting_info'])->save();
            ContentService::notify($run->company_id, $reviewers, 'info_needed',
                "The AI needs more information: {$task->title}", $text,
                ['task_id' => $task->id, 'agent_run_id' => $run->id]);

            return;
        }

        $input = $run->input;

        $item = DB::transaction(function () use ($run, $task, $text, $input) {
            $item = ContentItem::forceCreate([
                'company_id' => $run->company_id,
                'client_id' => $run->client_id,
                'task_id' => $task->id,
                'type' => $input['content_type'] ?? 'post',
                'platform' => $input['platform'] ?? 'instagram',
                'title' => $task->title,
                'status' => 'draft',
                'created_by_type' => 'agent',
                'created_by_id' => null,
                'source_run_id' => $run->id,
                'is_example' => false,
            ]);
            $version = ContentService::createVersion($item, [
                'body' => $text,
                'language' => ContentService::detectLanguage($text),
            ], 'agent', null, $run->id);
            $item->forceFill(['current_version_id' => $version->id])->save();
            $task->forceFill(['status' => 'waiting_approval'])->save();

            return $item;
        });

        // so the frontend can find the draft from the run it is polling
        $run->forceFill(['input' => $input + ['content_id' => $item->id]])->save();

        ContentService::notify($run->company_id, $reviewers, 'approval_needed',
            "Ready for your review: {$task->title}", null,
            ['task_id' => $task->id, 'content_id' => $item->id, 'agent_run_id' => $run->id]);
    }

    /** The AI rewrote a content item following the employee's notes: new version, back to draft. */
    private function afterRevision(AgentRun $run): void
    {
        $item = ContentItem::findOrFail($run->input['content_id']);
        $client = Client::find($run->client_id);
        $reviewers = ContentService::reviewerIds($run->company_id, $client);
        $text = trim((string) $run->output);

        if (ContentService::isNoteToEmployee($text)) {
            ContentService::notify($run->company_id, $reviewers, 'info_needed',
                "The AI needs more information: {$item->title}", $text,
                ['content_id' => $item->id, 'agent_run_id' => $run->id]);

            return;
        }

        DB::transaction(function () use ($run, $item, $text) {
            $version = ContentService::createVersion($item, [
                'body' => $text,
                'language' => ContentService::detectLanguage($text),
                'instruction' => $run->input['notes'] ?? null,
            ], 'agent', null, $run->id);
            $item->forceFill(['current_version_id' => $version->id, 'status' => 'draft'])->save();

            if ($item->task_id) {
                Task::whereKey($item->task_id)->update(['status' => 'waiting_approval']);
            }
        });

        ContentService::notify($run->company_id, $reviewers, 'approval_needed',
            "Revised version ready: {$item->title}", null,
            ['task_id' => $item->task_id, 'content_id' => $item->id, 'agent_run_id' => $run->id]);
    }

    /** The AI summarized a meeting: save the summary, insights and proposed action items. */
    private function afterMeeting(AgentRun $run): void
    {
        $meeting = Meeting::findOrFail($run->input['meeting_id']);
        $parsed = $this->parseJson((string) $run->output);

        if (! $parsed || empty($parsed['summary'])) {
            $meeting->forceFill(['status' => 'failed'])->save();
            ContentService::notify($run->company_id, ContentService::managerIds($run->company_id), 'failure',
                "The AI could not summarize the meeting: {$meeting->title}",
                'The answer was not in the expected format. Try again.', ['meeting_id' => $meeting->id, 'agent_run_id' => $run->id]);

            return;
        }

        $staff = User::where('company_id', $run->company_id)->whereNull('client_id')->where('status', 'active')->get(['id', 'name']);

        DB::transaction(function () use ($meeting, $parsed, $staff, $run) {
            $meeting->forceFill([
                'summary' => (string) $parsed['summary'],
                'key_insights' => array_values(array_filter((array) ($parsed['key_insights'] ?? []), 'is_string')),
                'status' => 'summarized',
            ])->save();

            // a new run replaces the earlier proposals (confirmed and rejected items stay)
            MeetingActionItem::where('meeting_id', $meeting->id)->where('status', 'proposed')->delete();

            foreach ((array) ($parsed['action_items'] ?? []) as $a) {
                if (! is_array($a) || blank($a['description'] ?? null)) {
                    continue;
                }
                $name = mb_strtolower(trim((string) ($a['assignee'] ?? '')));
                $assignee = $name === '' ? null : $staff->first(fn ($u) => mb_strtolower($u->name) === $name);
                $due = $a['due_date'] ?? null;

                MeetingActionItem::forceCreate([
                    'company_id' => $run->company_id,
                    'meeting_id' => $meeting->id,
                    'description' => (string) $a['description'],
                    'suggested_assignee_id' => $assignee?->id,
                    'due_date' => is_string($due) && preg_match('/^\d{4}-\d{2}-\d{2}$/', $due) ? $due : null,
                    'status' => 'proposed',
                ]);
            }
        });

        $this->storeMeetingKnowledge($meeting->fresh(), $run);

        ContentService::notify($run->company_id, ContentService::managerIds($run->company_id), 'meeting_summarized',
            "Meeting summary ready: {$meeting->title}", null, ['meeting_id' => $meeting->id, 'agent_run_id' => $run->id]);
    }

    /**
     * Put the meeting (summary, key points, proposed action items) into the client's knowledge base, next to the
     * client's documents, so the agents can find what was said and decided in earlier meetings. A new summary of
     * the same meeting replaces the older copy. Never breaks the summary: knowledge is a bonus.
     */
    private function storeMeetingKnowledge(Meeting $meeting, AgentRun $run): void
    {
        try {
            $ai = app(AiService::class);

            foreach (KnowledgeItem::where('source_type', 'meeting')->where('source_id', $meeting->id)->get() as $old) {
                if ($old->embedding_ref) {
                    $ai->deleteKnowledge((int) $run->company_id, $old->embedding_ref);
                }
                $old->delete();
            }

            $clientName = Client::whereKey($meeting->client_id)->value('name') ?? 'the client';
            $points = collect((array) $meeting->key_insights)->filter(fn ($p) => is_string($p) && $p !== '')
                ->map(fn ($p) => '- ' . $p)->implode("\n");
            $actions = MeetingActionItem::where('meeting_id', $meeting->id)->whereIn('status', ['proposed', 'confirmed'])
                ->orderBy('id')->pluck('description')->map(fn ($d) => '- ' . $d)->implode("\n");

            $title = 'Meeting: ' . $meeting->title . ' (' . $meeting->held_at->toDateString() . ')';
            $text = "Meeting with {$clientName}, held on " . $meeting->held_at->toDateString() . ".\n"
                . "Title: {$meeting->title}\n"
                . "Summary: {$meeting->summary}\n"
                . ($points !== '' ? "Key points and decisions:\n{$points}\n" : '')
                . ($actions !== '' ? "Action items agreed:\n{$actions}\n" : '');

            $result = $ai->addKnowledge((int) $run->company_id, (int) $meeting->client_id, $title, $text);

            KnowledgeItem::forceCreate([
                'company_id' => $run->company_id,
                'client_id' => $meeting->client_id,
                'source_type' => 'meeting',
                'source_id' => $meeting->id,
                'title' => $title,
                'content' => $text,
                'tags' => ['meeting'],
                'embedding_ref' => $result['doc_id'] ?? null,
            ]);
        } catch (Throwable) {
            // the meeting summary is already saved; the knowledge copy can be made by summarizing again
        }
    }

    /** The AI analysed the numbers: replace the open recommendations with the new ones. */
    private function afterRecommend(AgentRun $run): void
    {
        $parsed = $this->parseJson((string) $run->output);
        $items = collect((array) ($parsed['recommendations'] ?? []))
            ->filter(fn ($r) => is_array($r) && filled($r['recommendation'] ?? null))->take(8)->values();

        if ($items->isEmpty()) {
            $run->forceFill(['status' => 'failed', 'error' => 'The answer was not in the expected format. Try again.'])->save();
            ContentService::notify($run->company_id, ContentService::managerIds($run->company_id), 'failure',
                'The AI could not write recommendations', 'The answer was not in the expected format. Try again.',
                ['client_id' => $run->client_id, 'agent_run_id' => $run->id]);

            return;
        }

        DB::transaction(function () use ($run, $items) {
            Recommendation::where('client_id', $run->client_id)->where('status', 'new')->delete();
            foreach ($items as $r) {
                Recommendation::forceCreate([
                    'company_id' => $run->company_id,
                    'client_id' => $run->client_id,
                    'recommendation' => (string) $r['recommendation'],
                    'based_on' => [
                        'title' => mb_substr((string) ($r['title'] ?? ''), 0, 255),
                        'reason' => (string) ($r['reason'] ?? ''),
                        'priority' => in_array($r['priority'] ?? null, ['low', 'medium', 'high'], true) ? $r['priority'] : 'medium',
                        'period' => $run->input['period'] ?? null,
                        'agent_run_id' => $run->id,
                    ],
                    'status' => 'new',
                ]);
            }
        });

        ContentService::notify($run->company_id, ContentService::managerIds($run->company_id), 'recommendations_ready',
            'New AI recommendations are ready', Client::find($run->client_id)?->name,
            ['client_id' => $run->client_id, 'agent_run_id' => $run->id]);
    }

    /** The AI should answer with JSON only, but may wrap it in a code fence or add a sentence. */
    private function parseJson(string $text): ?array
    {
        $start = strpos($text, '{');
        $end = strrpos($text, '}');
        if ($start === false || $end === false || $end < $start) {
            return null;
        }
        $data = json_decode(substr($text, $start, $end - $start + 1), true);

        return is_array($data) ? $data : null;
    }

    public function failed(Throwable $e): void
    {
        AgentRun::whereKey($this->agentRunId)->update([
            'status' => 'failed',
            'error' => mb_substr($e->getMessage(), 0, 1000),
            'finished_at' => now(),
        ]);

        $run = AgentRun::find($this->agentRunId);
        if ($run) {
            $this->storeEvents($run, app(AiService::class));
        }
        $mode = $run?->input['mode'] ?? null;
        if ($mode === 'meeting') {
            Meeting::whereKey($run->input['meeting_id'] ?? 0)->update(['status' => 'failed']);
            ContentService::notify($run->company_id, ContentService::managerIds($run->company_id), 'failure',
                'The AI could not summarize the meeting', mb_substr($e->getMessage(), 0, 300),
                ['meeting_id' => $run->input['meeting_id'] ?? null, 'agent_run_id' => $run->id]);

            return;
        }
        if ($mode === 'recommend') {
            ContentService::notify($run->company_id, ContentService::managerIds($run->company_id), 'failure',
                'The AI could not write recommendations', mb_substr($e->getMessage(), 0, 300),
                ['client_id' => $run->client_id, 'agent_run_id' => $run->id]);

            return;
        }
        if (! in_array($mode, ['task', 'revise'], true)) {
            return;
        }

        if ($mode === 'task' && $run->task_id) {
            Task::whereKey($run->task_id)->update(['status' => 'failed']);
        }

        $title = $mode === 'task'
            ? (Task::whereKey($run->task_id)->value('title') ?? 'task')
            : (ContentItem::whereKey($run->input['content_id'] ?? 0)->value('title') ?? 'content');

        ContentService::notify($run->company_id,
            ContentService::reviewerIds($run->company_id, Client::find($run->client_id)),
            'failure', "The AI could not finish: {$title}", mb_substr($e->getMessage(), 0, 300),
            ['task_id' => $run->task_id, 'agent_run_id' => $run->id]);
    }
}
