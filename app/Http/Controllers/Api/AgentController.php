<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Jobs\RunAgentRequest;
use App\Models\AgentRun;
use App\Models\Client;
use App\Models\ContentItem;
use App\Models\Conversation;
use App\Models\Message;
use App\Models\Task;
use App\Services\AiService;
use App\Services\ContentService;
use App\Services\StuckWork;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Schema;
use Illuminate\Support\Str;

class AgentController extends Controller
{
    /**
     * Conversation turn with the Main Agent. Returns at once; poll GET /agent/runs/{id}.
     * UC-30: send `task_id` and/or `content_id` to talk about a specific task or content item: the agent
     * receives its details, and the run (GET /agent/runs/{id}) shows `task_id` / `content_id`.
     */
    public function chat(Request $request): JsonResponse
    {
        $data = $request->validate([
            'client_id' => ['required', 'integer'],
            'message' => ['required', 'string', 'max:4000'],
            'conversation_id' => ['nullable', 'integer'],
            'language' => ['nullable', 'string', 'max:30'],
            'task_id' => ['nullable', 'integer'],
            'content_id' => ['nullable', 'integer'],
        ]);

        $user = $request->user();
        abort_if($user->company_id === null, 403, 'A platform admin cannot run agents.');

        // The company scope makes this 404 for a client of another company
        $client = Client::findOrFail($data['client_id']);

        // The task / content must belong to the same client (a task without a client fits any)
        $task = ! empty($data['task_id']) ? Task::findOrFail($data['task_id']) : null;
        abort_if($task && $task->client_id && (int) $task->client_id !== (int) $client->id, 422, 'This task belongs to another client.');
        $item = ! empty($data['content_id']) ? ContentItem::with('currentVersion')->findOrFail($data['content_id']) : null;
        abort_if($item && (int) $item->client_id !== (int) $client->id, 422, 'This content belongs to another client.');

        if (! empty($data['conversation_id'])) {
            $conversation = Conversation::where('user_id', $user->id)
                ->where('client_id', $client->id)
                ->findOrFail($data['conversation_id']);
        } else {
            $attributes = [
                'company_id' => $user->company_id,
                'scope' => 'main_agent',
                'user_id' => $user->id,
                'client_id' => $client->id,
                'agent' => 'main',
                'title' => Str::limit($data['message'], 60),
            ];
            if ($task && Schema::hasColumn('conversations', 'task_id')) {
                $attributes['task_id'] = $task->id;
            }
            $conversation = Conversation::forceCreate($attributes);
        }

        Message::forceCreate([
            'company_id' => $user->company_id,
            'conversation_id' => $conversation->id,
            'sender_type' => 'user',
            'sender_id' => $user->id,
            'content' => $data['message'],
        ]);

        // What the agent reads: the employee's words, with the task / content they are talking about in front
        $toAgent = $data;
        $toAgent['message'] = $this->contextFor($task, $item) . $data['message'];

        $run = $this->startRun($user->company_id, $client->id, 'chat', $toAgent, $conversation->id, $task?->id, $item?->id);

        return response()->json([
            'agent_run_id' => $run->id,
            'conversation_id' => $conversation->id,
            'task_id' => $task?->id,
            'content_id' => $item?->id,
            'status' => 'running',
        ], 202);
    }

    /** One-shot request, no conversation history. */
    public function run(Request $request): JsonResponse
    {
        $data = $request->validate([
            'client_id' => ['required', 'integer'],
            'message' => ['required', 'string', 'max:4000'],
            'language' => ['nullable', 'string', 'max:30'],
        ]);

        $user = $request->user();
        abort_if($user->company_id === null, 403, 'A platform admin cannot run agents.');

        $client = Client::findOrFail($data['client_id']);
        $run = $this->startRun($user->company_id, $client->id, 'run', $data, null);

        return response()->json(['agent_run_id' => $run->id, 'status' => 'running'], 202);
    }

    /**
     * Poll this while status is running. Besides the result it tells which agent is working now
     * (`current_agent`), how long it runs (`elapsed_seconds`) and what happened so far (`events`, in order):
     * each event is {n, time, agent, label, detail}, for example "Agent Started", "Tool Execution Completed",
     * "Agent Final Answer". While running they come live from the AI service; after the run they are read
     * from the database. A run stuck for more than 10 minutes is marked failed here, so the polling ends.
     */
    public function show(int $id): JsonResponse
    {
        StuckWork::sweepThrottled();
        $run = AgentRun::findOrFail($id);
        [$current, $events] = $this->progress($run);

        return response()->json([
            'id' => $run->id,
            'status' => $run->status,
            'mode' => $run->input['mode'] ?? null,
            'task_id' => $run->task_id,
            'content_id' => $run->input['content_id'] ?? null,
            'needs_info' => ContentService::isNoteToEmployee((string) $run->output),
            'conversation_id' => $run->conversation_id,
            'output' => $run->output,
            'verification_status' => $run->verification_status,
            'original_output' => $run->original_output,
            'error' => $run->error,
            'started_at' => $run->started_at,
            'finished_at' => $run->finished_at,
            'current_agent' => $current,
            'elapsed_seconds' => $run->started_at->diffInSeconds($run->finished_at ?? now()),
            'events' => $events,
        ]);
    }

    public function messages(Request $request, int $id): JsonResponse
    {
        $conversation = Conversation::where('user_id', $request->user()->id)->findOrFail($id);

        return response()->json(
            $conversation->messages()->orderBy('id')
                ->get(['id', 'sender_type', 'sender_agent', 'content', 'meta', 'created_at'])
        );
    }

    /** [current agent, events]: live from the AI service while running, from agent_run_steps afterwards. */
    private function progress(AgentRun $run): array
    {
        if ($run->status === 'running') {
            try {
                $live = app(AiService::class)->runEvents($run->company_id, $run->id);

                return [$live['current_agent'] ?? $run->agent, array_values((array) ($live['events'] ?? []))];
            } catch (\Throwable) {
                return [$run->agent, []]; // the AI service is busy or down: no progress, the run itself is unaffected
            }
        }

        $events = $run->agentRunSteps()->orderBy('step_order')->get()->map(fn ($s) => [
            'n' => $s->step_order,
            'time' => $s->started_at,
            'agent' => $s->agent,
            'label' => $s->action,
            'detail' => $s->output,
        ])->values()->all();

        return [null, $events];
    }

    /** A short briefing about the task / content the employee is asking about (empty when there is none). */
    private function contextFor(?Task $task, ?ContentItem $item): string
    {
        $lines = [];
        if ($task) {
            $lines[] = "Task #{$task->id}: \"{$task->title}\" (status {$task->status}, priority {$task->priority}"
                . ($task->due_at ? ', due ' . $task->due_at->toDateTimeString() : '') . ').';
            if ($task->description) {
                $lines[] = 'Task description: ' . Str::limit($task->description, 1200);
            }
        }
        if ($item) {
            $lines[] = "Content #{$item->id}: \"{$item->title}\" ({$item->type} for {$item->platform}, status {$item->status}).";
            if ($item->currentVersion?->body) {
                $lines[] = 'Current text of this content: ' . Str::limit($item->currentVersion->body, 1500);
            }
        }

        return $lines === [] ? '' :
            "[Context: the employee is asking about the following. Use it when it is relevant.]\n" . implode("\n", $lines)
            . "\n\nEmployee message: ";
    }

    private function startRun(int $companyId, int $clientId, string $mode, array $data, ?int $conversationId,
        ?int $taskId = null, ?int $contentId = null): AgentRun
    {
        $run = AgentRun::forceCreate([
            'company_id' => $companyId,
            'client_id' => $clientId,
            'conversation_id' => $conversationId,
            'task_id' => $taskId,
            'agent' => 'main',
            'status' => 'running',
            'input' => array_filter([
                'mode' => $mode,
                'message' => $data['message'],
                'language' => $data['language'] ?? 'English',
                'content_id' => $contentId,
            ], fn ($v) => $v !== null),
            'started_at' => now(),
        ]);

        RunAgentRequest::dispatch($run->id);

        return $run;
    }
}
