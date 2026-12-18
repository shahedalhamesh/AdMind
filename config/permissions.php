<?php

/*
 * Default roles created for every new company.
 * Permission format: "<area>.<action>". "*" = everything, "clients.*" = every clients action.
 * An entry that starts with "!" takes a permission away, even from "*" (see User::hasPermission).
 * The values are copied into roles.permissions (JSON) when a company is created,
 * so each company can later customize its own roles.
 *
 * Client page tabs:
 *  - documents:    the Employee adds and deletes (documents.manage), the Manager only views (documents.view),
 *                  the Owner does not have them.
 *  - satisfaction: only the Manager (views, records, replies). The Owner and the Employee do not have it.
 *  - contracts:    only the Owner. The Manager and the Employee do not have it.
 *  - ai_policy:    only the Owner (ai_policy.manage, which the Owner gets from "*"). Everyone can still read the
 *                  effective policy (ai-policies/effective), so the buttons the policy turns off are hidden.
 *  - recommendations: only the Manager (recommendations.manage). The Owner does not have it.
 *  - reports:      the Manager makes and shares them (reports.*). The Owner only views them, the Employee and
 *                  the Client view what they are allowed to see. The AI performance page has its own permission
 *                  (ai_performance.view), so the Owner keeps it while reports are view-only.
 * After changing this file, update the roles that already exist with: php artisan roles:sync
 */
return [
    'roles' => [
        'Owner' => ['*', '!documents.*', '!satisfaction.*', '!reports.create', '!reports.update', '!reports.delete', '!recommendations.*'],
        'Manager' => [
            'clients.*', 'tasks.*', 'content.*', 'campaigns.*',
            'approvals.*', 'reports.*', 'agents.run', 'users.view',
            'documents.view', 'satisfaction.*', 'ai_performance.view', 'recommendations.manage',
        ],
        'Employee' => [
            'clients.view', 'tasks.view', 'tasks.update', 'content.*',
            'campaigns.view', 'agents.run', 'reports.view',
            'documents.view', 'documents.manage',
        ],
        'Client' => [
            'content.view', 'approvals.respond', 'requests.create', 'reports.view',
        ],
    ],
];