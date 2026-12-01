import {
  and,
  notInArray,
  or,
  type SQL,
  type SQLWrapper,
  sql,
} from "drizzle-orm";
import { columnTable } from "../database/schema";
import {
  aliasedColumn,
  columnHiddenCondition,
} from "./column-hidden-condition";
import type { TaskScope, TaskScopes } from "./task-scope";

// Pegasus fork (PEGA-170, PEGA-172): history entries (activities,
// notifications) that name a column hidden from the member (restricted, or
// before their entry column) as old or new status stay hidden too, so a
// released card's history does not reveal those stages. Only builds SQL,
// like task-visible-condition.ts.

type StatusEntry = {
  /** jsonb with `oldStatus` / `newStatus` slugs; entries without them pass. */
  eventData: SQLWrapper;
  /** Projects the slugs may belong to (the task's, the one it moved from). */
  projectIds: readonly SQLWrapper[];
};

function namesNoHiddenColumn(
  scope: TaskScope,
  { eventData, projectIds }: StatusEntry,
): SQL | undefined {
  const hidden = columnHiddenCondition(scope, aliasedColumn("status_column"));
  if (!hidden) return undefined;
  return sql`not exists (select 1 from ${columnTable} as status_column where status_column.project_id in (${sql.join([...projectIds], sql`, `)}) and status_column.slug in (${eventData}->>'oldStatus', ${eventData}->>'newStatus') and ${hidden})`;
}

/** `undefined` for a scope that hides no column. */
export function statusChangeVisibleCondition(
  scope: TaskScope | null,
  entry: StatusEntry,
): SQL | undefined {
  return scope ? namesNoHiddenColumn(scope, entry) : undefined;
}

/** The same for reads that span workspaces. */
export function statusChangesVisibleCondition(
  scopes: TaskScopes,
  entry: StatusEntry & { workspaceId: SQLWrapper },
): SQL | undefined {
  const hiding = [...scopes].flatMap(([workspaceId, scope]) => {
    const visible = namesNoHiddenColumn(scope, entry);
    return visible ? [{ workspaceId, visible }] : [];
  });
  if (hiding.length === 0) return undefined;
  return or(
    notInArray(
      sql`${entry.workspaceId}`,
      hiding.map((h) => h.workspaceId),
    ),
    ...hiding.map(({ workspaceId, visible }) =>
      and(sql`${entry.workspaceId} = ${workspaceId}`, visible),
    ),
  );
}
