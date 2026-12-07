import { and, eq, inArray, sql } from "drizzle-orm";
import db, { schema } from "../database";
import { publishEvent } from "../events";

// Pegasus fork (PEGA-172, 18804): members whose scope a snapshot changed get
// their open boards and lists refetched through the scoped endpoints
// (`ws/index.ts`, `pegasus_scope.updated`), without reload or new login.
// `"all"` stands for the first snapshot, which governs every member at once.
export async function announceScopeChanges(
  workspaceId: string,
  emails: readonly string[] | "all",
): Promise<void> {
  if (emails !== "all" && emails.length === 0) return;
  const { userTable, workspaceUserTable } = schema;
  const members = await db
    .select({ id: userTable.id })
    .from(workspaceUserTable)
    .innerJoin(userTable, eq(userTable.id, workspaceUserTable.userId))
    .where(
      and(
        eq(workspaceUserTable.workspaceId, workspaceId),
        emails === "all"
          ? undefined
          : inArray(sql`lower(${userTable.email})`, [...emails]),
      ),
    )
    .orderBy(userTable.id);
  if (members.length === 0) return;
  await publishEvent("pegasus_scope.updated", {
    workspaceId,
    userIds: members.map((member) => member.id),
  });
}
