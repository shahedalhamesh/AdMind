<?php

namespace App\Console\Commands;

use App\Models\Role;
use Illuminate\Console\Command;

/**
 * Resets the four default roles (Owner, Manager, Employee, Client) of EVERY agency to config/permissions.php.
 * Run it after changing that file, because the permissions are copied into the roles table when an agency is created.
 *
 *   php artisan roles:sync --dry   (only shows how many roles would change)
 *   php artisan roles:sync
 */
class SyncRolePermissions extends Command
{
    protected $signature = 'roles:sync {--dry : Show what would change without saving}';

    protected $description = 'Reset the default roles of every agency to config/permissions.php';

    public function handle(): int
    {
        $changed = 0;

        foreach (config('permissions.roles') as $name => $permissions) {
            foreach (Role::withoutGlobalScopes()->where('name', $name)->get() as $role) {
                if (($role->permissions ?? []) == $permissions) {
                    continue;
                }
                $changed++;
                $this->line(($this->option('dry') ? 'would change' : 'changed') . ": {$name} (company {$role->company_id})");
                if (! $this->option('dry')) {
                    $role->forceFill(['permissions' => $permissions])->save();
                }
            }
        }

        $this->info($changed . ' role(s) ' . ($this->option('dry') ? 'would change.' : 'updated.'));

        return self::SUCCESS;
    }
}
