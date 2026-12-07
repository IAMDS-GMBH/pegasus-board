import { and, eq } from "drizzle-orm";
import db from "../../database";
import { notificationTable } from "../../database/schema";

import type { PermissionMap } from "../../utils/role-permissions";
import { loadTaskScopes } from "../../task-scope/load-task-scopes";
import { notificationReadAccess } from "../resource-access";
import { notificationWorkspaceFilter } from "../workspace-filter";

async function clearNotifications(
  userId: string,
  workspaceId?: string,
  onlyRead = false,
  apiKeyPermissions?: PermissionMap | null,
) {
  const taskScopes = await loadTaskScopes(userId);
  const access = await notificationReadAccess(
    userId,
    notificationTable.resourceId,
    notificationTable.resourceType,
    taskScopes,
    apiKeyPermissions,
    workspaceId,
  );
  await db
    .delete(notificationTable)
    .where(
      and(
        eq(notificationTable.userId, userId),
        onlyRead ? eq(notificationTable.isRead, true) : undefined,
        notificationWorkspaceFilter(workspaceId),
        access,
      ),
    );

  return { success: true };
}

export default clearNotifications;
