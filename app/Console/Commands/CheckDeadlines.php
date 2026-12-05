<?php

namespace App\Console\Commands;

use App\Models\Client;
use App\Models\Contract;
use App\Models\Notification;
use App\Models\Task;
use App\Services\AiPolicyService;
use App\Services\ContentService;
use Illuminate\Console\Command;

/**
 * Watches the deadlines of the agency, for every company at once:
 *  - a task past its due date is reported to the person who owns it (UC-09 / UC-08);
 *  - a task more than 24 hours late is escalated to the person chosen in the client's AI policy
 *    (escalate_to_user_id), else to the managers (UC-54);
 *  - a contract that ends within 30 days becomes "expiring" and the managers are told (UC-15);
 *  - a contract past its end date becomes "expired".
 * Each alert is sent once per day at most, so running it every hour does not repeat itself.
 * Run by hand: php artisan admind:check-deadlines     Automatic: php artisan schedule:work
 */
class CheckDeadlines extends Command
{
    protected $signature = 'admind:check-deadlines';

    protected $description = 'Alert about overdue tasks and contracts that are ending soon';

    private const EXPIRING_DAYS = 30;

    public function handle(): int
    {
        $tasks = $this->checkTasks();
        [$expiring, $expired] = $this->checkContracts();

        $this->info("Overdue task alerts: {$tasks}. Contracts expiring: {$expiring}. Contracts expired: {$expired}.");

        return self::SUCCESS;
    }

    private function checkTasks(): int
    {
        $sent = 0;
        $overdue = Task::withoutGlobalScopes()
            ->whereNotNull('due_at')->where('due_at', '<', now())
            ->whereNotIn('status', ['completed', 'failed'])
            ->get();

        foreach ($overdue as $task) {
            $client = $task->client_id ? Client::withoutGlobalScopes()->find($task->client_id) : null;
            $days = max(1, (int) ceil($task->due_at->diffInHours(now()) / 24));
            $late = $task->due_at->diffInHours(now()) >= 24;

            // who owns it: the assigned person, else the people who review the client's work
            $owners = $task->assignee_user_id
                ? [(int) $task->assignee_user_id]
                : ContentService::reviewerIds((int) $task->company_id, $client);

            if (! $this->alreadySent((int) $task->company_id, 'task_id', $task->id, 'overdue')) {
                ContentService::notify((int) $task->company_id, $owners, 'deadline',
                    "Task overdue: {$task->title}",
                    'It was due on '.$task->due_at->toDateString().'.',
                    ['task_id' => $task->id, 'reason' => 'overdue']);
                $sent++;
            }

            if ($late && ! $this->alreadySent((int) $task->company_id, 'task_id', $task->id, 'escalated')) {
                $policy = AiPolicyService::effective((int) $task->company_id, $task->client_id ? (int) $task->client_id : null);
                $target = ! empty($policy['escalate_to_user_id'])
                    ? [(int) $policy['escalate_to_user_id']]
                    : ContentService::managerIds((int) $task->company_id);

                ContentService::notify((int) $task->company_id, $target, 'deadline',
                    "Escalated: task late by {$days} day(s): {$task->title}",
                    ($client ? "Client: {$client->name}. " : '').'Please check it or move the deadline.',
                    ['task_id' => $task->id, 'reason' => 'escalated']);
                $sent++;
            }
        }

        return $sent;
    }

    /** @return array{0:int,1:int} contracts marked expiring, contracts marked expired */
    private function checkContracts(): array
    {
        $expiring = 0;
        $expired = 0;

        $contracts = Contract::withoutGlobalScopes()
            ->whereIn('status', ['active', 'expiring'])->whereNotNull('ends_on')->get();

        foreach ($contracts as $contract) {
            $client = Client::withoutGlobalScopes()->find($contract->client_id);
            $name = $client?->name ?? 'a client';
            $recipients = ContentService::managerIds((int) $contract->company_id);
            if ($client?->responsible_user_id) {
                $recipients[] = (int) $client->responsible_user_id;
            }

            if ($contract->ends_on->lt(today())) {
                $contract->forceFill(['status' => 'expired'])->save();
                ContentService::notify((int) $contract->company_id, $recipients, 'deadline',
                    "Contract expired: {$name}", "{$contract->service} ended on ".$contract->ends_on->toDateString().'.',
                    ['contract_id' => $contract->id, 'client_id' => $contract->client_id, 'reason' => 'contract_expired']);
                $expired++;
            } elseif ($contract->ends_on->lte(today()->addDays(self::EXPIRING_DAYS))) {
                if ($contract->status === 'active') {
                    $contract->forceFill(['status' => 'expiring'])->save();
                }
                if (! $this->alreadySent((int) $contract->company_id, 'contract_id', $contract->id, 'contract_expiring', 24 * 7)) {
                    $left = today()->diffInDays($contract->ends_on);
                    ContentService::notify((int) $contract->company_id, $recipients, 'deadline',
                        "Contract ending in {$left} day(s): {$name}", "{$contract->service} ends on ".$contract->ends_on->toDateString().'. Time to talk about the renewal.',
                        ['contract_id' => $contract->id, 'client_id' => $contract->client_id, 'reason' => 'contract_expiring']);
                    $expiring++;
                }
            }
        }

        return [$expiring, $expired];
    }

    /** True when this alert was already sent to this company within the last $hours hours. */
    private function alreadySent(int $companyId, string $key, int $id, string $reason, int $hours = 24): bool
    {
        return Notification::withoutGlobalScopes()
            ->where('company_id', $companyId)->where('type', 'deadline')
            ->where("data->{$key}", $id)->where('data->reason', $reason)
            ->where('created_at', '>=', now()->subHours($hours))
            ->exists();
    }
}
