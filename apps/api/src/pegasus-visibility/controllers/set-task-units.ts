import { and, eq, inArray, sql } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db, { schema } from "../../database";
import type { TaskUnitInput } from "../schema";
import { warnUnknownTaskEntryColumns } from "../warn-unknown-entry-columns";

// Tasks not listed keep their unit. One unknown or foreign task rejects the
// whole request so the Hub never half-applies a reconciliation.
async function setTaskUnits(
  workspaceId: string,
  tasks: readonly TaskUnitInput[],
) {
  if (tasks.length === 0) return { tasks: 0 };

  const stored = await db.transaction(async (tx) => {
    const ids = tasks.map((task) => task.taskId);
    const found = await tx
      .select({ id: schema.taskTable.id })
      .from(schema.taskTable)
      .innerJoin(
        schema.projectTable,
        eq(schema.taskTable.projectId, schema.projectTable.id),
      )
      .where(
        and(
          inArray(schema.taskTable.id, ids),
          eq(schema.projectTable.workspaceId, workspaceId),
        ),
      );
    const foundIds = new Set(found.map((task) => task.id));
    const missing = ids.filter((id) => !foundIds.has(id));
    if (missing.length > 0) {
      throw new HTTPException(400, {
        message: `Tasks not found in this workspace: ${missing.join(", ")}`,
      });
    }

    await tx
      .insert(schema.pegasusTaskUnitTable)
      .values(
        tasks.map(({ taskId, unitId, entryColumn }) => ({
          taskId,
          unitId,
          entryColumn: entryColumn ?? null,
        })),
      )
      .onConflictDoUpdate({
        target: schema.pegasusTaskUnitTable.taskId,
        set: {
          unitId: sql`excluded.unit_id`,
          entryColumn: sql`excluded.entry_column`,
        },
      });
    return { tasks: tasks.length };
  });
  await warnUnknownTaskEntryColumns(tasks);
  return stored;
}

export default setTaskUnits;
