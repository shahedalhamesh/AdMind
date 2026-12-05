<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\PublishJob;
use App\Models\Task;
use Carbon\Carbon;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * UC-28: one calendar for the content plan. Scheduled and published posts, plus the due dates of tasks.
 *
 * GET /api/calendar?from=2026-12-01&to=2026-12-31&client_id=1
 * Defaults to the current month; at most 93 days at a time.
 */
class CalendarController extends Controller
{
    public function index(Request $request): JsonResponse
    {
        $request->validate([
            'from' => ['nullable', 'date'],
            'to' => ['nullable', 'date'],
            'client_id' => ['nullable', 'integer'],
        ]);

        $from = $request->filled('from') ? Carbon::parse($request->query('from'))->startOfDay() : now()->startOfMonth();
        $to = $request->filled('to') ? Carbon::parse($request->query('to'))->endOfDay() : $from->copy()->endOfMonth();
        abort_if($to->lt($from), 422, 'The end date cannot be before the start date.');
        abort_if($from->diffInDays($to) > 93, 422, 'Ask for at most 93 days at a time.');

        $user = $request->user();
        $clientId = $user->client_id ?: ($request->filled('client_id') ? (int) $request->query('client_id') : null);
        $items = [];

        // Posts: every publish job in the range (pending, published, failed, cancelled)
        $jobs = PublishJob::with(['content:id,client_id,title,type,platform,status', 'socialAccount:id,platform,account_name'])
            ->whereBetween('scheduled_at', [$from, $to])
            ->whereHas('content', function ($q) use ($clientId) {
                if ($clientId) {
                    $q->where('client_id', $clientId);
                }
            })
            ->orderBy('scheduled_at')->get();

        foreach ($jobs as $job) {
            $items[] = [
                'kind' => 'post',
                'id' => $job->id,
                'content_id' => $job->content_id,
                'client_id' => $job->content?->client_id,
                'title' => $job->content?->title,
                'type' => $job->content?->type,
                'platform' => $job->content?->platform ?? $job->socialAccount?->platform,
                'status' => $job->status,
                'overdue' => $job->status === 'pending' && $job->scheduled_at->isPast(),
                'at' => $job->scheduled_at->toIso8601String(),
            ];
        }

        // Task due dates: staff only. An employee without tasks.assign sees only their own tasks.
        if (! $user->client_id && $user->hasPermission('tasks.view')) {
            $tasks = Task::whereBetween('due_at', [$from, $to])->orderBy('due_at');
            if ($clientId) {
                $tasks->where('client_id', $clientId);
            }
            if (! $user->hasPermission('tasks.assign')) {
                $tasks->where('assignee_user_id', $user->id);
            }

            foreach ($tasks->get() as $task) {
                $items[] = [
                    'kind' => 'task',
                    'id' => $task->id,
                    'client_id' => $task->client_id,
                    'title' => $task->title,
                    'status' => $task->status,
                    'priority' => $task->priority,
                    'overdue' => $task->due_at->isPast() && ! in_array($task->status, ['completed', 'failed'], true),
                    'at' => $task->due_at->toIso8601String(),
                ];
            }
        }

        usort($items, fn ($a, $b) => strcmp($a['at'], $b['at']));

        return response()->json([
            'from' => $from->toDateString(),
            'to' => $to->toDateString(),
            'items' => $items,
        ]);
    }
}
