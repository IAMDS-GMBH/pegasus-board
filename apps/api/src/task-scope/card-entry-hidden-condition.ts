import { type SQL, type SQLWrapper, sql } from "drizzle-orm";
import { columnTable, pegasusTaskUnitTable } from "../database/schema";
import type { ColumnRefs } from "./column-hidden-condition";
import type { TaskScope } from "./task-scope";

/**
 * Pegasus fork (PEGA-61, Paketweg): the one rule for "this column sits before
 * the task's own entry column" (`pegasus_task_unit.entry_column`), for scopes
 * that follow the card. A task without a row or slug, or with a slug the
 * column's project lacks, matches nothing. Never null, so `not(...)` is safe.
 * `undefined` when the scope does not follow the card. Only builds SQL, like
 * column-hidden-condition.ts.
 */
export function cardEntryHiddenCondition(
  scope: TaskScope | null,
  column: Pick<ColumnRefs, "projectId" | "position">,
  taskId: SQLWrapper,
): SQL | undefined {
  if (!scope?.entryFromCard) return undefined;
  return sql`exists (select 1 from ${pegasusTaskUnitTable} as card_entry inner join ${columnTable} as card_entry_column on card_entry_column.project_id = ${column.projectId} and card_entry_column.slug = card_entry.entry_column where card_entry.task_id = ${taskId} and card_entry_column.position > ${column.position})`;
}
