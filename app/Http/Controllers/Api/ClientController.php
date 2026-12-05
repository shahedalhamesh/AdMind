<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Client;
use App\Models\User;
use App\Services\ContentService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;

class ClientController extends Controller
{
    // The company scope on Client already limits everything here to the user's own company.

    /** Optional filters: ?status=active&q=cafe&responsible_user_id=3 */
    public function index(Request $request): JsonResponse
    {
        $query = $this->visible($request)->orderBy('name');

        if ($request->filled('status')) {
            $query->where('status', $request->query('status'));
        }
        if ($request->filled('q')) {
            $query->where('name', 'like', '%' . $request->query('q') . '%');
        }
        if ($request->filled('responsible_user_id')) {
            $query->where('responsible_user_id', $request->query('responsible_user_id'));
        }

        return response()->json($this->withResponsible($query->get()));
    }

    public function show(Request $request, int $id): JsonResponse
    {
        return response()->json($this->withResponsible($this->visible($request)->with('brandIdentity')->findOrFail($id)));
    }

    public function store(Request $request): JsonResponse
    {
        $data = $request->validate($this->rules($request, creating: true));

        $client = Client::create($data + [
            'agreed_services' => $data['agreed_services'] ?? [],
            'status' => $data['status'] ?? 'active',
        ]);

        $this->notifyResponsible($request, $client, null);

        return response()->json($this->withResponsible($client), 201);
    }

    public function update(Request $request, int $id): JsonResponse
    {
        $client = Client::findOrFail($id);
        $before = $client->responsible_user_id;
        $client->update($request->validate($this->rules($request, creating: false)));

        $this->notifyResponsible($request, $client, $before);

        return response()->json($this->withResponsible($client->fresh()));
    }

    /** Soft delete: the client can be restored from the database, its AI memory is kept. */
    public function destroy(int $id): JsonResponse
    {
        Client::findOrFail($id)->delete();

        return response()->json(['message' => 'Client deleted.']);
    }

    /** Adds `responsible_user` {id, name} (or null) to one client or to a list of clients. */
    private function withResponsible($clients)
    {
        $list = $clients instanceof Client ? collect([$clients]) : $clients;
        $users = User::whereIn('id', $list->pluck('responsible_user_id')->filter()->unique())->pluck('name', 'id');

        foreach ($list as $client) {
            $id = $client->responsible_user_id;
            $client->setAttribute('responsible_user', $id && isset($users[$id]) ? ['id' => $id, 'name' => $users[$id]] : null);
        }

        return $clients;
    }

    /**
     * UC-06: tell the employee that a client was assigned to them (only when the responsible person
     * is new, and never to the person who made the change).
     */
    private function notifyResponsible(Request $request, Client $client, ?int $before): void
    {
        $now = $client->responsible_user_id;
        if (! $now || (int) $now === (int) $before || (int) $now === (int) $request->user()->id) {
            return;
        }

        ContentService::notify((int) $client->company_id, [(int) $now], 'client_assigned',
            "You are now responsible for {$client->name}", 'You will see this client and get its approvals and alerts.',
            ['client_id' => $client->id]);
    }

    /**
     * Owner and Manager (permission tasks.assign) see every client of the company; an Employee sees
     * only the clients they are responsible for. A client's own login keeps the existing scope.
     */
    private function visible(Request $request)
    {
        $query = Client::query();
        $user = $request->user();

        if ($user->company_id !== null && ! $user->client_id && ! $user->hasPermission('tasks.assign')) {
            $query->where('responsible_user_id', $user->id);
        }

        return $query;
    }

    private function rules(Request $request, bool $creating): array
    {
        $required = $creating ? 'required' : 'sometimes';
        $companyId = $request->user()->company_id;

        return [
            'name' => [$required, 'string', 'max:255'],
            'industry' => ['nullable', 'string', 'max:255'],
            'contact_name' => ['nullable', 'string', 'max:255'],
            'contact_email' => ['nullable', 'email', 'max:255'],
            'contact_phone' => ['nullable', 'string', 'max:50'],
            'goals' => ['nullable', 'string'],
            'agreed_services' => ['nullable', 'array'],
            'status' => ['sometimes', Rule::in(['active', 'paused', 'churned'])],
            // the responsible employee must be an active staff member of the same company (not a client login)
            'responsible_user_id' => ['nullable', 'integer', Rule::exists('users', 'id')
                ->where('company_id', $companyId)->whereNull('client_id')->where('status', 'active')],
        ];
    }
}
