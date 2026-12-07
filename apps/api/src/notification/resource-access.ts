import { and, eq, exists, inArray, type SQLWrapper, sql } from "drizzle-orm";
import db from "../database";
import {
  projectTable,
  taskTable,
  userTable,
  workspaceRoleTable,
  workspaceUserTable,
} from "../database/schema";
import { projectAccessCondition } from "../project-access/project-access-condition";
import { loadTaskScopes } from "../task-scope/load-task-scopes";
import { statusChangesVisibleCondition } from "../task-scope/status-change-visible-condition";
import type { TaskScopes } from "../task-scope/task-scope";
import { tasksVisibleCondition } from "../task-scope/task-visible-condition";
import { hasInstanceAdminRole } from "../utils/instance-admin-role";
import { type PermissionMap, rolesAllow } from "../utils/role-permissions";
import { splitRoles } from "../utils/split-roles";
import { notBannedCondition } from "../utils/user-ban";
import { workspacePermissionGrants } from "../utils/workspace-permission-grants";

// Membership, rather than public visibility or global admin privileges, defines
// who may be subscribed to private task activity. Archived workspaces hide
// their notifications until restored. Use the same predicate when
// creating, reading and delivering notifications, including historical rows.
// Pegasus fork (PEGA-6, PEGA-141): `taskScopes` (from `loadTaskScopes(userId)`)
// also hides tasks outside a restricted role's scope. Required, so a new
// caller cannot forget it.
export function notificationResourceAccess(
  userId: string,
  resourceId: string | null | SQLWrapper,
  resourceType: string | null | SQLWrapper,
  taskScopes: TaskScopes,
  readGrants?: { taskWorkspaceIds: string[]; workspaceIds: string[] },
) {
  const taskVisible =
    tasksVisibleCondition(taskScopes, {
      id: sql`notification_task.id`,
      assigneeId: sql`notification_task.assignee_id`,
      projectId: sql`notification_task.project_id`,
      status: sql`notification_task.status`,
      workspaceId: sql`notification_project.workspace_id`,
    }) ?? sql`true`;
  const taskRead = readGrants
    ? inArray(
        sql`notification_project.workspace_id`,
        readGrants.taskWorkspaceIds,
      )
    : sql`true`;
  const workspaceRead = readGrants
    ? inArray(sql`notification_member.workspace_id`, readGrants.workspaceIds)
    : sql`true`;
  return sql<boolean>`(
    (${resourceId}::text IS NULL AND ${resourceType}::text IS NULL)
    OR (${resourceType}::text = 'task' AND EXISTS (
      SELECT 1 FROM task AS notification_task
      JOIN project AS notification_project ON notification_project.id = notification_task.project_id
      JOIN workspace_member AS notification_member ON notification_member.workspace_id = notification_project.workspace_id
      JOIN workspace AS notification_workspace ON notification_workspace.id = notification_project.workspace_id
      WHERE notification_task.id = ${resourceId} AND notification_member.user_id = ${userId}
        AND notification_workspace.archived_at IS NULL
        AND ${projectAccessCondition(userId, sql`notification_project.id`)}
        AND ${taskRead}
        AND ${taskVisible}
    ))
    OR (${resourceType}::text = 'workspace' AND EXISTS (
      SELECT 1 FROM workspace_member AS notification_member
      JOIN workspace AS notification_workspace ON notification_workspace.id = notification_member.workspace_id
      WHERE notification_member.workspace_id = ${resourceId} AND notification_member.user_id = ${userId}
        AND notification_workspace.archived_at IS NULL
        AND ${workspaceRead}
    ))
  )`;
}

// Apply current role and key grants in SQL before list limits or UPDATE RETURNING.
// One batch covers every involved workspace, regardless of notification count.
export async function notificationReadAccess(
  userId: string,
  resourceId: string | null | SQLWrapper,
  resourceType: string | null | SQLWrapper,
  taskScopes: TaskScopes,
  apiKeyPermissions?: PermissionMap | null,
  workspaceId?: string,
) {
  const grants = await workspacePermissionGrants(userId, {
    apiKeyPermissions,
    workspaceIds: workspaceId ? [workspaceId] : undefined,
  });
  return notificationResourceAccess(
    userId,
    resourceId,
    resourceType,
    taskScopes,
    {
      taskWorkspaceIds: grants.workspaceIds.filter((id) =>
        grants.allows(id, { task: ["read"] }),
      ),
      workspaceIds: grants.workspaceIds.filter((id) =>
        grants.allows(id, { workspace: ["read"] }),
      ),
    },
  );
}

export async function canReceiveResourceNotification(
  userId: string,
  resourceId?: string | null,
  resourceType?: string | null,
  database: Pick<typeof db, "select"> = db,
  // Pegasus fork (PEGA-170): a status change naming a restricted column does
  // not reach a recipient who does not see restricted columns.
  eventData?: unknown,
) {
  const taskScopes = await loadTaskScopes(userId);
  const statusVisible =
    resourceId && resourceType === "task" && eventData
      ? statusChangesVisibleCondition(taskScopes, {
          eventData: sql`${JSON.stringify(eventData)}::jsonb`,
          taskId: taskTable.id,
          projectIds: [taskTable.projectId],
          workspaceId: projectTable.workspaceId,
        })
      : undefined;
  // Keep creation/delivery authorization to one SELECT, including when the
  // caller injects a transaction. Joining the current resource's role rows
  // avoids adding grant lookups for every recipient or scheduled reminder.
  const workspaceId = sql<string>`CASE
    WHEN ${resourceType ?? null}::text = 'workspace' THEN ${resourceId ?? null}::text
    WHEN ${resourceType ?? null}::text = 'task' THEN (
      SELECT recipient_project.workspace_id FROM task AS recipient_task
      JOIN project AS recipient_project ON recipient_project.id = recipient_task.project_id
      WHERE recipient_task.id = ${resourceId ?? null}
    )
  END`;
  const rows = await database
    .select({
      id: userTable.id,
      instanceRole: userTable.role,
      memberRole: workspaceUserTable.role,
      storedRole: workspaceRoleTable.role,
      permission: workspaceRoleTable.permission,
    })
    .from(userTable)
    .leftJoin(
      workspaceUserTable,
      and(
        eq(workspaceUserTable.userId, userTable.id),
        eq(workspaceUserTable.workspaceId, workspaceId),
      ),
    )
    .leftJoin(
      workspaceRoleTable,
      eq(workspaceRoleTable.workspaceId, workspaceUserTable.workspaceId),
    )
    .where(
      and(
        eq(userTable.id, userId),
        notBannedCondition(),
        notificationResourceAccess(
          userId,
          resourceId ?? null,
          resourceType ?? null,
          taskScopes,
        ),
        statusVisible &&
          exists(
            database
              .select({ one: sql`1` })
              .from(taskTable)
              .innerJoin(projectTable, eq(taskTable.projectId, projectTable.id))
              .where(and(eq(taskTable.id, resourceId ?? ""), statusVisible)),
          ),
      ),
    );
  if (!rows.length) return false;
  if (!resourceId && !resourceType) return true;
  if (hasInstanceAdminRole(rows[0]?.instanceRole)) return true;
  const required: PermissionMap =
    resourceType === "task" ? { task: ["read"] } : { workspace: ["read"] };
  return rolesAllow(
    splitRoles(rows[0]?.memberRole),
    rows.flatMap((row) =>
      row.storedRole
        ? [{ role: row.storedRole, permission: row.permission }]
        : [],
    ),
    required,
  );
}
