import { and, inArray } from "drizzle-orm";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import type { TouchedColumn } from "../column-lock/column-change";
import db from "../database";
import { columnTable, pegasusTaskUnitTable } from "../database/schema";
import { cardEntryHiddenCondition } from "./card-entry-hidden-condition";
import { resolveTaskScope } from "./resolve-task-scope";

/**
 * Pegasus fork (PEGA-61): a member following the card may not move a card
 * into a column before the card's own entry column, so it cannot vanish under
 * her hands. The column itself is visible to her, so this is a plain 403.
 */
export async function assertCardEntriesKept(
  c: Context,
  touched: readonly TouchedColumn[],
): Promise<void> {
  const moves = touched.filter(
    (t): t is TouchedColumn & { taskId: string } =>
      t.into && t.taskId !== undefined,
  );
  if (moves.length === 0) return;
  const beforeEntry = cardEntryHiddenCondition(
    await resolveTaskScope(c),
    columnTable,
    pegasusTaskUnitTable.taskId,
  );
  if (!beforeEntry) return;

  const blocked = await db
    .select({
      taskId: pegasusTaskUnitTable.taskId,
      projectId: columnTable.projectId,
      slug: columnTable.slug,
    })
    .from(pegasusTaskUnitTable)
    .innerJoin(
      columnTable,
      and(
        inArray(columnTable.projectId, [
          ...new Set(moves.map((m) => m.projectId)),
        ]),
        inArray(columnTable.slug, [...new Set(moves.map((m) => m.slug))]),
      ),
    )
    .where(
      and(
        inArray(pegasusTaskUnitTable.taskId, [
          ...new Set(moves.map((m) => m.taskId)),
        ]),
        beforeEntry,
      ),
    );
  const hit = moves.some((move) =>
    blocked.some(
      (row) =>
        row.taskId === move.taskId &&
        row.projectId === move.projectId &&
        row.slug === move.slug,
    ),
  );
  if (hit) {
    throw new HTTPException(403, {
      message: "A card cannot move before its entry column",
    });
  }
}
