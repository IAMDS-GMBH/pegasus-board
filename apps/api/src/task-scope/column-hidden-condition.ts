import { or, type SQL, type SQLWrapper, sql } from "drizzle-orm";
import { columnTable } from "../database/schema";
import type { TaskScope } from "./task-scope";

// Pegasus fork (PEGA-170, PEGA-172): the one rule for "this column is hidden
// from the scope". Only builds SQL, like task-visible-condition.ts.

export type ColumnRefs = {
  projectId: SQLWrapper;
  position: SQLWrapper;
  isRestricted: SQLWrapper;
};

/** References to a column table under a raw SQL alias. */
export function aliasedColumn(alias: string): ColumnRefs {
  const name = sql.identifier(alias);
  return {
    projectId: sql`${name}.project_id`,
    position: sql`${name}.position`,
    isRestricted: sql`${name}.is_restricted`,
  };
}

/**
 * The column is restricted (if the scope hides those) or sits before the
 * column with the scope's entry slug in its project. A slug the project
 * lacks matches no row and so hides nothing. Never null, so `not(...)` is
 * safe on outer-joined columns. `undefined` when the scope hides no column.
 */
export function columnHiddenCondition(
  scope: TaskScope | null,
  column: ColumnRefs,
): SQL | undefined {
  return or(
    scope?.hidesRestrictedColumns
      ? sql`${column.isRestricted} is true`
      : undefined,
    scope?.entryColumnSlug
      ? sql`exists (select 1 from ${columnTable} as entry_column where entry_column.project_id = ${column.projectId} and entry_column.slug = ${scope.entryColumnSlug} and entry_column.position > ${column.position})`
      : undefined,
  );
}
