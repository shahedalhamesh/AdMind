<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\BrandIdentity;
use App\Models\Client;
use App\Services\AiService;
use App\Services\ContentService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use RuntimeException;

/**
 * The brand profile of a client. Laravel is the source of truth (brand_identities);
 * every save is also pushed to the AI service so the agents write in the client's voice.
 *
 * Two ways in:
 *  - the agency team (permission clients.view / clients.update) through /clients/{id}/profile,
 *  - the client's own login through /my-profile (its own client only, no extra permission needed).
 */
class ClientProfileController extends Controller
{
    public function __construct(private AiService $ai)
    {
    }

    // ------------------------------------------------------------ the agency team

    public function show(Request $request, int $id): JsonResponse
    {
        $client = $this->visibleClient($request, $id);

        return response()->json(['profile' => BrandIdentity::where('client_id', $client->id)->first()]);
    }

    public function update(Request $request, int $id): JsonResponse
    {
        $client = $this->visibleClient($request, $id);

        return response()->json($this->save($client, $request->validate($this->rules())));
    }

    /** Delete the profile (Owner, Manager). The AI memory is reset to the client's name and industry only. */
    public function destroy(Request $request, int $id): JsonResponse
    {
        $client = $this->visibleClient($request, $id);
        BrandIdentity::where('client_id', $client->id)->delete();

        $synced = true;
        $syncError = null;
        try {
            $this->ai->saveProfile($client->company_id, $client->id, [
                'client_name' => $client->name,
                'industry' => (string) $client->industry,
                'brand_tone' => '',
                'audience' => '',
                'platforms' => '',
                'avoid' => '',
            ]);
        } catch (RuntimeException $e) {
            $synced = false;
            $syncError = $e->getMessage();
        }

        return response()->json(['message' => 'Profile deleted.', 'ai_synced' => $synced, 'ai_error' => $syncError]);
    }

    // ------------------------------------------------------- the client's own login

    /** The client reads its own profile. */
    public function mine(Request $request): JsonResponse
    {
        $client = $this->ownClient($request);

        return response()->json([
            'client' => ['id' => $client->id, 'name' => $client->name],
            'profile' => BrandIdentity::where('client_id', $client->id)->first(),
        ]);
    }

    /** The client fills in or edits its own profile. The agency's Owner and Managers (and the responsible employee) are notified. */
    public function updateMine(Request $request): JsonResponse
    {
        $client = $this->ownClient($request);
        $result = $this->save($client, $request->validate($this->rules()));

        $recipients = ContentService::managerIds($client->company_id);
        if ($client->responsible_user_id) {
            $recipients[] = (int) $client->responsible_user_id;
        }
        ContentService::notify($client->company_id, $recipients, 'client_profile_updated',
            "{$client->name} updated its brand profile", null,
            ['client_id' => $client->id]);

        return response()->json($result);
    }

    /** Same as the team's "fill it from a brief", for the client's own login. Nothing is saved. */
    public function extractMine(Request $request): JsonResponse
    {
        $this->ownClient($request);

        return $this->extract($request);
    }

    // ------------------------------------------------------------------ both

    /**
     * Read a raw brief (email, notes) and PROPOSE profile fields. Nothing is saved:
     * the person reviews the fields, then saves them with PUT.
     * Takes a few seconds (it calls the language model).
     */
    public function extract(Request $request): JsonResponse
    {
        $data = $request->validate(['text' => ['required', 'string', 'min:10', 'max:20000']]);

        try {
            $fields = $this->ai->extractProfile($data['text']);
        } catch (RuntimeException $e) {
            return response()->json(['message' => $e->getMessage()], 502);
        }

        return response()->json([
            'saved' => false,
            'proposed' => [
                'industry' => $fields['industry'] ?? null,
                'tone' => $fields['brand_tone'] ?? null,
                'target_audience' => $fields['audience'] ?? null,
                'platforms' => $this->toList($fields['platforms'] ?? []),
                'forbidden_words' => $this->toList($fields['avoid'] ?? []),
            ],
            'raw' => $fields,
        ]);
    }

    // --------------------------------------------------------------- helpers

    private function rules(): array
    {
        return [
            'tone' => ['required', 'string', 'max:255'],
            'target_audience' => ['required', 'string'],
            'content_style' => ['nullable', 'string'],
            'guidelines' => ['nullable', 'string'],
            'colors' => ['nullable', 'array'],
            'fonts' => ['nullable', 'array'],
            'forbidden_words' => ['nullable', 'array'],
            'forbidden_words.*' => ['string'],
            'platforms' => ['nullable', 'array'],
            'platforms.*' => ['string'],
        ];
    }

    /** Save the profile here, then push it to the AI memory (the profile stays saved even if the push fails). */
    private function save(Client $client, array $data): array
    {
        // company_id is guarded against mass assignment, so it is set with forceFill
        $profile = BrandIdentity::firstOrNew(['client_id' => $client->id]);
        $profile->forceFill([
            'company_id' => $client->company_id,
            'tone' => $data['tone'],
            'target_audience' => $data['target_audience'],
            'content_style' => $data['content_style'] ?? '',
            'guidelines' => $data['guidelines'] ?? null,
            'colors' => $data['colors'] ?? [],
            'fonts' => $data['fonts'] ?? [],
            'forbidden_words' => $data['forbidden_words'] ?? [],
            'platforms' => $data['platforms'] ?? [],
        ])->save();

        $synced = true;
        $syncError = null;
        try {
            $this->ai->saveProfile($client->company_id, $client->id, [
                'client_name' => $client->name,
                'industry' => (string) $client->industry,
                'brand_tone' => $profile->tone,
                'audience' => $profile->target_audience,
                'platforms' => implode(', ', $profile->platforms ?? []),
                'avoid' => implode(', ', $profile->forbidden_words ?? []),
            ]);
        } catch (RuntimeException $e) {
            $synced = false;
            $syncError = $e->getMessage();
        }

        return ['profile' => $profile, 'ai_synced' => $synced, 'ai_error' => $syncError];
    }

    /** The client of the person who asks: only its own client. Staff get 403. */
    private function ownClient(Request $request): Client
    {
        $user = $request->user();
        abort_unless($user->client_id, 403, 'Only a client login can use this.');

        return Client::findOrFail($user->client_id);
    }

    /** A client the team member may see: an Employee only sees the clients they are responsible for. */
    private function visibleClient(Request $request, int $id): Client
    {
        $user = $request->user();
        $query = Client::query();
        if ($user->company_id !== null && ! $user->client_id && ! $user->hasPermission('tasks.assign')) {
            $query->where('responsible_user_id', $user->id);
        }

        return $query->findOrFail($id);
    }

    private function toList(mixed $value): array
    {
        if (is_array($value)) {
            return array_values(array_filter(array_map('trim', array_map('strval', $value))));
        }

        return array_values(array_filter(array_map('trim', preg_split('/[,،\n]+/u', (string) $value))));
    }
}
