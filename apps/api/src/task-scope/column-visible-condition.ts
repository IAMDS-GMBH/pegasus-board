import { not, type SQL } from "drizzle-orm";
import { columnTable } from "../database/schema";
import {
  type ColumnRefs,
  columnHiddenCondition,
} from "./column-hidden-condition";
import type { TaskScope } from "./task-scope";

/**
 * Pegasus fork (PEGA-170, PEGA-172): the column is one the scope shows.
 * `undefined` when every column is visible, so it drops out of `and(...)`.
 */
export function columnVisibleCondition(
  scope: TaskScope | null,
  column: ColumnRefs = columnTable,
): SQL | undefined {
  const hidden = columnHiddenCondition(scope, column);
  return hidden ? not(hidden) : undefined;
}
