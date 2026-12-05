<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Concerns\ResolvesCompany;
use App\Http\Controllers\Controller;
use App\Models\Client;
use App\Models\Task;
use App\Models\TaskDependency;
use App\Models\AgentRun;
use App\Jobs\RunAgentRequest;
use App\Models\User;
use App\Services\ContentService;
use App\Services\StuckWork;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

/**
 * Tasks. A person with permission tasks.assign (Owner, Manager) sees and manages every task of
 * the company. Anyone else (Employee) only sees the tasks assigned to them and can only change
 * their status.
 */
class TaskController extends Controller
{
    use ResolvesCompany;

    private const STATUSES = ['new', 'in_progress', 'waiting_info', 'waiting_approval', 'completed', 'failed'];
    private const PRIORITIES = ['low', 'medium', 'high', 'urgent'];
    private const AGENTS = ['main', 'client', 'content', 'campaign', 'analytics'];

    /**
     * Filters: status (one or comma separated), priority, client_id, assignee_user_id,
     * mine=1, overdue=1, top_level=1 (no subtasks), per_page (max 100).
     */
    public function index(Request $request): JsonResponse
    {
        $query = $this->visible($request)
            ->with(['assigneeUser:id,name', 'client:id,name'])
            ->withCount('subtasks')
            ->orderByRaw("FIELD(priority, 'urgent', 'high', 'medium', 'low')")
            ->orderByRaw('due_at IS NULL')
            ->orderBy('due_at')
            ->orderByDesc('id');

        if ($request->filled('status')) {
            $query->whereIn('status', explode(',', $request->query('status')));
        }
        foreach (['priority', 'client_id', 'assignee_user_id'] as $filter) {
            if ($request->filled($filter)) {
                $query->where($filter, $request->query($filter));
            }
        }
        if ($request->boolean('mine')) {
            $query->where('assignee_user_id', $request->user()->id);
        }
        if ($request->boolean('overdue')) {
            $query->where('due_at', '<', now())->whereNotIn('status', ['completed', 'failed']);
        }
        if ($request->boolean('top_level')) {
            $query->whereNull('parent_task_id');
        }

        return response()->json($query->paginate(min((int) $request->query('per_page', 20), 100)));
    }

    public function show(Request $request, int $id): JsonResponse
    {
        $task = $this->visible($request)
            ->with(['assigneeUser:id,name', 'client:id,name', 'parentTask:id,title', 'contentItems:id,task_id,title,status,type,platform'])
            ->findOrFail($id);

        $dependsOn = Task::whereIn('id', TaskDependency::where('task_id', $task->id)->pluck('depends_on_task_id'))
            ->get(['id', 'title', 'status']);

        return response()->json([
            'task' => $task,
            'subtasks' => $task->subtasks()->orderBy('id')->get(['id', 'title', 'status', 'assignee_user_id', 'due_at']),
            'depends_on' => $dependsOn,
            'blocked' => $dependsOn->contains(fn ($t) => $t->status !== 'completed'),
        ]);
    }

    public function store(Request $request): JsonResponse
    {
        $companyId = $this->companyId($request);

        $data = $request->validate([
            'title' => ['required', 'string', 'max:255'],
            'description' => ['nullable', 'string'],
            'type' => ['nullable', 'string', 'max:50'],
            'client_id' => ['nullable', 'integer'],
            'parent_task_id' => ['nullable', 'integer'],
            'assignee_user_id' => ['nullable', 'integer'],
            'assignee_agent' => ['nullable', Rule::in(self::AGENTS)],
            'priority' => ['nullable', Rule::in(self::PRIORITIES)],
            'due_at' => ['nullable', 'date'],
        ]);

        if (! empty($data['client_id'])) {
            Client::where('company_id', $companyId)->findOrFail($data['client_id']);
        }
        if (! empty($data['parent_task_id'])) {
            Task::where('company_id', $companyId)->findOrFail($data['parent_task_id']);
        }

        // No deadline given: the system suggests one from the priority (it can be changed afterwards)
        $dueSuggested = empty($data['due_at']);
        $dueAt = $data['due_at'] ?? $this->suggestedDueAt($data['priority'] ?? 'medium');

        $task = Task::forceCreate([
            'company_id' => $companyId,
            'client_id' => $data['client_id'] ?? null,
            'parent_task_id' => $data['parent_task_id'] ?? null,
            'title' => $data['title'],
            'description' => $data['description'] ?? null,
            'type' => $data['type'] ?? 'general',
            'source' => 'manager',
            'priority' => $data['priority'] ?? 'medium',
            'status' => 'new',
            'due_at' => $dueAt,
            'created_by_type' => 'user',
            'created_by_id' => $request->user()->id,
        ] + $this->assignee($companyId, $data));

        $this->notifyAssigned($task, $request->user()->id);

        return response()->json(
            array_merge($task->load(['assigneeUser:id,name', 'client:id,name'])->toArray(), ['due_suggested' => $dueSuggested]),
            201
        );
    }

    public function update(Request $request, int $id): JsonResponse
    {
        $user = $request->user();
        $task = $this->visible($request)->findOrFail($id);
        $canManage = $user->hasPermission('tasks.assign');
        $companyId = (int) $task->company_id;

        $rules = ['status' => ['sometimes', Rule::in(self::STATUSES)]];
        if ($canManage) {
            $rules += [
                'title' => ['sometimes', 'string', 'max:255'],
                'description' => ['sometimes', 'nullable', 'string'],
                'type' => ['sometimes', 'string', 'max:50'],
                'client_id' => ['sometimes', 'nullable', 'integer'],
                'parent_task_id' => ['sometimes', 'nullable', 'integer'],
                'assignee_user_id' => ['sometimes', 'nullable', 'integer'],
                'assignee_agent' => ['sometimes', 'nullable', Rule::in(self::AGENTS)],
                'priority' => ['sometimes', Rule::in(self::PRIORITIES)],
                'due_at' => ['sometimes', 'nullable', 'date'],
            ];
        }
        // Without tasks.assign only "status" is accepted: other fields are ignored
        $data = $request->validate($rules);

        if (! empty($data['client_id'])) {
            Client::where('company_id', $companyId)->findOrFail($data['client_id']);
        }
        if (! empty($data['parent_task_id'])) {
            $parentId = (int) $data['parent_task_id'];
            Task::where('company_id', $companyId)->findOrFail($parentId);
            if ($this->makesParentCycle($task->id, $parentId)) {
                throw ValidationException::withMessages(['parent_task_id' => 'A task cannot be its own parent or sit under its own subtask.']);
            }
        }

        $changes = collect($data)->except(['assignee_user_id', 'assignee_agent'])->all();
        if (array_key_exists('assignee_user_id', $data) || array_key_exists('assignee_agent', $data)) {
            $changes += $this->assignee($companyId, $data);
        }

        if (isset($data['status']) && $data['status'] !== $task->status) {
            // "Waiting for approval" is set by the system only (when the AI draft goes to review)
            abort_if($data['status'] === 'waiting_approval', 422,
                'The status "waiting_approval" is set by the system, not by hand.');
            // Only a person who manages tasks (Owner, Manager) can mark a task completed by hand
            abort_if($data['status'] === 'completed' && ! $canManage, 403,
                'Only a manager can mark a task as completed.');
            if ($data['status'] === 'completed') {
                $blocked = TaskDependency::where('task_id', $task->id)
                    ->whereIn('depends_on_task_id', Task::where('status', '!=', 'completed')->select('id'))->exists();
                abort_if($blocked, 422, 'This task is blocked by unfinished tasks.');
                $changes['completed_at'] = now();
            } else {
                $changes['completed_at'] = null;
            }
            if ($data['status'] === 'in_progress' && ! $task->started_at) {
                $changes['started_at'] = now();
            }
        }

        $oldAssignee = $task->assignee_user_id;
        $task->update($changes);
        if ((int) $task->assignee_user_id !== (int) $oldAssignee) {
            $this->notifyAssigned($task, $user->id);
        }

        return response()->json($task->fresh(['assigneeUser:id,name', 'client:id,name']));
    }

    /**
     * Let the AI do the task. Works for a task given to the content agent, and also for a task given
     * to a person: the person opens the task and chooses "Create with AI" (or does it by hand instead).
     * The task needs a client. The result becomes a content draft linked to the task; the task goes to
     * waiting_approval and the client's responsible employee gets a notification. Returns 202 + agent_run_id.
     * Body (all optional): content_type (post|reel|video|story|ad), platform, language,
     * notes (extra facts from the person, for example the details of an offer; the AI treats them as part of the request).
     */
    public function run(Request $request, int $id): JsonResponse
    {
        // only a task this person can see (an Employee: their own tasks)
        $task = $this->visible($request)->findOrFail($id);

        $byAgent = $task->assignee_type === 'agent' && $task->assignee_agent === 'content';
        $byPerson = $task->assignee_type === 'user' && $task->assignee_user_id !== null;

        abort_unless($byAgent || $byPerson, 422,
            'Only tasks assigned to a person or to the content agent can be run by the AI for now.');
        abort_unless($task->client_id, 422, 'The task needs a client.');

        // a person may start by hand (in_progress) and still ask the AI afterwards
        $allowed = $byPerson ? ['new', 'in_progress', 'failed', 'waiting_info'] : ['new', 'failed', 'waiting_info'];
        abort_unless(in_array($task->status, $allowed, true), 422, 'This task is already running or finished.');

        $blocked = TaskDependency::where('task_id', $task->id)
            ->whereIn('depends_on_task_id', Task::where('status', '!=', 'completed')->select('id'))->exists();
        abort_if($blocked, 422, 'This task is blocked by unfinished tasks.');

        StuckWork::sweepThrottled();
        abort_if(AgentRun::where('task_id', $task->id)->where('status', 'running')->exists(), 422,
            'The AI is already working on this task.');

        $data = $request->validate([
            'content_type' => ['nullable', Rule::in(['post', 'reel', 'video', 'story', 'ad'])],
            'platform' => ['nullable', Rule::in(['instagram', 'facebook', 'tiktok', 'x', 'linkedin', 'snapchat'])],
            'language' => ['nullable', 'string', 'max:30'],
            'notes' => ['nullable', 'string', 'max:2000'],
        ]);
        $contentType = $data['content_type'] ?? 'post';
        $platform = $data['platform'] ?? 'instagram';
        $language = $data['language'] ?? 'English';

        $notes = trim((string) ($data['notes'] ?? ''));

        $message = "Task: {$task->title}\n"
            . ($task->description ? "Details: {$task->description}\n" : '')
            . ($notes !== '' ? "Extra information from the employee (use it as facts for this task): {$notes}\n" : '')
            . "Write a {$contentType} for {$platform} in {$language}, following the client's brand profile. "
            . 'Return only the final text, ready to publish. '
            . 'If information is missing, answer with "Note to employee:" and say what is missing.';

        $run = AgentRun::forceCreate([
            'company_id' => $task->company_id,
            'task_id' => $task->id,
            'client_id' => $task->client_id,
            'agent' => 'content',
            'status' => 'running',
            'input' => [
                'mode' => 'task',
                'message' => $message,
                'language' => $language,
                'content_type' => $contentType,
                'platform' => $platform,
            ],
            'started_at' => now(),
        ]);

        $task->forceFill(['status' => 'in_progress', 'started_at' => $task->started_at ?? now(), 'completed_at' => null])->save();

        RunAgentRequest::dispatch($run->id);

        return response()->json(['agent_run_id' => $run->id, 'status' => 'running'], 202);
    }

    /** Deletes the task and its subtasks. */
    public function destroy(int $id): JsonResponse
    {
        Task::findOrFail($id)->delete();

        return response()->json(['message' => 'Task deleted.']);
    }

    /** "This task cannot finish before another task finishes". Body: {"depends_on_task_id": 5} */
    public function addDependency(Request $request, int $id): JsonResponse
    {
        $task = Task::findOrFail($id);
        $data = $request->validate(['depends_on_task_id' => ['required', 'integer']]);
        $other = Task::where('company_id', $task->company_id)->findOrFail($data['depends_on_task_id']);

        if ($other->id === $task->id) {
            throw ValidationException::withMessages(['depends_on_task_id' => 'A task cannot depend on itself.']);
        }
        if (TaskDependency::where('task_id', $task->id)->where('depends_on_task_id', $other->id)->exists()) {
            throw ValidationException::withMessages(['depends_on_task_id' => 'This dependency already exists.']);
        }
        if ($this->makesDependencyCycle($task->id, $other->id)) {
            throw ValidationException::withMessages(['depends_on_task_id' => 'This would create a circular dependency.']);
        }

        TaskDependency::forceCreate([
            'company_id' => $task->company_id,
            'task_id' => $task->id,
            'depends_on_task_id' => $other->id,
        ]);

        return response()->json(['depends_on' => $this->dependsOn($task->id)], 201);
    }

    public function removeDependency(int $id, int $dependsOnId): JsonResponse
    {
        $task = Task::findOrFail($id);
        TaskDependency::where('task_id', $task->id)->where('depends_on_task_id', $dependsOnId)->delete();

        return response()->json(['depends_on' => $this->dependsOn($task->id)]);
    }

    // ---------------------------------------------------------------- helpers

    /** Suggested deadline by priority: urgent 1 day, high 3 days, medium 7 days, low 14 days. */
    private function suggestedDueAt(string $priority): \Illuminate\Support\Carbon
    {
        $days = ['urgent' => 1, 'high' => 3, 'medium' => 7, 'low' => 14][$priority] ?? 7;

        return now()->addDays($days)->setTime(17, 0);
    }

    /** Tell the assigned person (not when they assigned it to themselves). */
    private function notifyAssigned(Task $task, int $byUserId): void
    {
        if ($task->assignee_user_id && (int) $task->assignee_user_id !== $byUserId) {
            ContentService::notify((int) $task->company_id, [(int) $task->assignee_user_id], 'task_assigned',
                "New task: {$task->title}", $task->due_at ? 'Due ' . $task->due_at->toDateString() : null,
                ['task_id' => $task->id]);
        }
    }

    private function visible(Request $request): Builder
    {
        $query = Task::query();
        $user = $request->user();

        if ($user->company_id !== null && ! $user->hasPermission('tasks.assign')) {
            // own tasks, plus tasks given to the AI for a client this person is responsible for
            $query->where(function ($q) use ($user) {
                $q->where('assignee_user_id', $user->id)
                    ->orWhere(function ($q2) use ($user) {
                        $q2->where('assignee_type', 'agent')
                            ->whereIn('client_id', Client::where('responsible_user_id', $user->id)->select('id'));
                    });
            });
        }

        return $query;
    }

    /** Fields for assignee_type / assignee_user_id / assignee_agent. Only one of the two may be sent. */
    private function assignee(int $companyId, array $data): array
    {
        $userId = $data['assignee_user_id'] ?? null;
        $agent = $data['assignee_agent'] ?? null;

        if ($userId && $agent) {
            throw ValidationException::withMessages(['assignee_user_id' => 'Assign the task to a person or to an agent, not both.']);
        }
        if ($agent) {
            return ['assignee_type' => 'agent', 'assignee_user_id' => null, 'assignee_agent' => $agent];
        }
        if ($userId) {
            // staff only: a client's own login cannot be assigned work
            User::where('company_id', $companyId)->whereNull('client_id')->where('status', 'active')->findOrFail($userId);
        }

        return ['assignee_type' => 'user', 'assignee_user_id' => $userId, 'assignee_agent' => null];
    }

    /** True when $parentId is $taskId itself or one of its descendants. */
    private function makesParentCycle(int $taskId, int $parentId): bool
    {
        $cursor = $parentId;
        for ($i = 0; $i < 50 && $cursor; $i++) {
            if ($cursor === $taskId) {
                return true;
            }
            $cursor = Task::whereKey($cursor)->value('parent_task_id');
        }

        return false;
    }

    /** True when $dependsOnId already depends (directly or not) on $taskId. */
    private function makesDependencyCycle(int $taskId, int $dependsOnId): bool
    {
        $seen = [];
        $queue = [$dependsOnId];
        while ($queue) {
            $node = array_pop($queue);
            if (isset($seen[$node])) {
                continue;
            }
            $seen[$node] = true;
            foreach (TaskDependency::where('task_id', $node)->pluck('depends_on_task_id') as $next) {
                if ($next === $taskId) {
                    return true;
                }
                $queue[] = $next;
            }
        }

        return false;
    }

    private function dependsOn(int $taskId)
    {
        return Task::whereIn('id', TaskDependency::where('task_id', $taskId)->pluck('depends_on_task_id'))
            ->get(['id', 'title', 'status']);
    }
}