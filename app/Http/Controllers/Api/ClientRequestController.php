<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Client;
use App\Models\ClientRequest;
use App\Services\ContentService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

/**
 * Requests a client sends to the agency from its portal (a new post, a campaign, a report, a complaint...).
 * The request goes to the employee in charge of the client, who marks it as done or declines it.
 * The Owner and the Manager see all the requests.
 *
 * status: new -> completed (the employee marked it as done) | rejected. (in_progress only exists on older requests.)
 */
class ClientRequestController extends Controller
{
    /** The client's own login sends a request. Body: type, subject, description, priority (default medium). */
    public function store(Request $request): JsonResponse
    {
        $user = $request->user();
        abort_unless($user->client_id, 403, 'Only a client can send a request.');

        $data = $request->validate([
            'type' => ['required', Rule::in(['content', 'campaign', 'report', 'complaint', 'other'])],
            'priority' => ['nullable', Rule::in(['low', 'medium', 'high', 'urgent'])],
            'subject' => ['required', 'string', 'max:255'],
            'description' => ['required', 'string', 'max:5000'],
        ]);
        $client = Client::findOrFail($user->client_id);

        $item = ClientRequest::forceCreate([
            'company_id' => $client->company_id,
            'client_id' => $client->id,
            'submitted_by_user_id' => $user->id,
            'type' => $data['type'],
            'priority' => $data['priority'] ?? 'medium',
            'subject' => $data['subject'],
            'description' => $data['description'],
            'status' => 'new',
        ]);

        // the request goes to the employee in charge of this client, and to the usual reviewers
        $receivers = array_values(array_unique(array_filter(array_merge(
            ContentService::reviewerIds($client->company_id, $client),
            [$client->responsible_user_id],
        ))));
        ContentService::notify($client->company_id, $receivers, 'client_request',
            "New request from {$client->name}: {$item->subject}", Str::limit($item->description, 200),
            ['client_request_id' => $item->id, 'client_id' => $client->id]);

        return response()->json($item, 201);
    }

    /** Filters: client_id, status, type, per_page (max 100). A client login only sees its own requests. */
    public function index(Request $request): JsonResponse
    {
        $query = $this->visible($request)->with(['client:id,name', 'task:id,title,status'])->orderByDesc('id');
        foreach (['client_id', 'status', 'type'] as $filter) {
            if ($request->filled($filter)) {
                $query->where($filter, $request->query($filter));
            }
        }
        $page = $query->paginate(min((int) $request->query('per_page', 20), 100));
        $page->getCollection()->each(fn ($r) => $this->syncCompleted($r));

        return response()->json($page);
    }

    public function show(Request $request, int $id): JsonResponse
    {
        $item = $this->visible($request)->with(['client:id,name', 'task:id,title,status,due_at'])->findOrFail($id);
        $this->syncCompleted($item);

        return response()->json($item);
    }

    /**
     * The employee in charge finished the request. new / in_progress -> completed, and the client is told.
     * (The Owner and the Manager can do it too.)
     */
    public function complete(Request $request, int $id): JsonResponse
    {
        $item = $this->visible($request)->findOrFail($id);
        abort_unless(in_array($item->status, ['new', 'in_progress'], true), 422, 'This request was already handled.');

        $item->forceFill(['status' => 'completed'])->save();
        $this->tellClient($item, 'Your request was completed', $item->subject);

        return response()->json($item->fresh());
    }

    /** Body: reason (optional, shown to the client in a notification). */
    public function reject(Request $request, int $id): JsonResponse
    {
        $item = $this->visible($request)->findOrFail($id);
        abort_unless($item->status === 'new', 422, 'This request was already handled.');
        $data = $request->validate(['reason' => ['nullable', 'string', 'max:1000']]);

        $item->forceFill(['status' => 'rejected'])->save();
        $this->tellClient($item, 'Your request was declined', trim($item->subject . (filled($data['reason'] ?? null) ? ': ' . $data['reason'] : '')));

        return response()->json($item);
    }

    // ------------------------------------------------------------ helpers

    private function visible(Request $request)
    {
        $user = $request->user();
        $query = ClientRequest::query();
        if ($user->client_id) {
            return $query->where('client_id', $user->client_id);
        }
        abort_unless($user->hasPermission('clients.view'), 403, 'You do not have permission to do this.');

        // the Owner and the Manager (tasks.assign) see every request; an employee only the requests of their own clients
        if (! $user->hasPermission('tasks.assign')) {
            $query->whereIn('client_id', Client::query()->where('responsible_user_id', $user->id)->select('id'));
        }

        return $query;
    }

    /** A request becomes completed when its task is completed. */
    private function syncCompleted(ClientRequest $item): void
    {
        if ($item->status === 'in_progress' && $item->task && $item->task->status === 'completed') {
            $item->forceFill(['status' => 'completed'])->save();
        }
    }

    private function tellClient(ClientRequest $item, string $title, ?string $body): void
    {
        if ($item->submitted_by_user_id) {
            ContentService::notify($item->company_id, [$item->submitted_by_user_id], 'request_update', $title, $body,
                ['client_request_id' => $item->id]);
        }
    }
}