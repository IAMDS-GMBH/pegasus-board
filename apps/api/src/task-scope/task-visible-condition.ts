import {
  and,
  inArray,
  notInArray,
  or,
  type SQL,
  type SQLWrapper,
  sql,
} from "drizzle-orm";
import {
  columnTable,
  pegasusTaskUnitTable,
  projectTable,
  taskTable,
} from "../database/schema";
import { cardEntryHiddenCondition } from "./card-entry-hidden-condition";
import {
  aliasedColumn,
  columnHiddenCondition,
} from "./column-hidden-condition";
import type { TaskScope, TaskScopes } from "./task-scope";

// Only builds SQL: no database handle, so modules that import it stay usable
// in unit tests that mock `../database`.

type TaskColumns = {
  id: SQLWrapper;
  assigneeId: SQLWrapper;
  projectId: SQLWrapper;
  status: SQLWrapper;
};

const taskColumns: TaskColumns = {
  id: taskTable.id,
  assigneeId: taskTable.userId,
  projectId: taskTable.projectId,
  status: taskTable.status,
};

/**
 * Pegasus fork (PEGA-170): the task does not sit in a restricted column of
 * its project. Matched by slug like the board, since `column_id` may be null.
 * The inner table gets its own name so it cannot clash with an outer join.
 */
export function outsideRestrictedColumn(
  task: Pick<TaskColumns, "projectId" | "status"> = taskColumns,
): SQL {
  return sql`not exists (select 1 from ${columnTable} as restricted_column where restricted_column.project_id = ${task.projectId} and restricted_column.slug = ${task.status} and restricted_column.is_restricted)`;
}

/**
 * Pegasus fork (PEGA-172, PEGA-61): the task does not sit in a column the
 * scope hides (restricted, or before the entry column), nor before its own
 * entry column. `undefined` when nothing is hidden.
 */
function outsideHiddenColumn(
  scope: TaskScope,
  task: Pick<TaskColumns, "id" | "projectId" | "status">,
): SQL | undefined {
  const column = aliasedColumn("hidden_column");
  const hidden = or(
    columnHiddenCondition(scope, column),
    cardEntryHiddenCondition(scope, column, task.id),
  );
  if (!hidden) return undefined;
  return sql`not exists (select 1 from ${columnTable} as hidden_column where hidden_column.project_id = ${task.projectId} and hidden_column.slug = ${task.status} and ${hidden})`;
}

/**
 * The single predicate for "this task is visible in the scope". `undefined`
 * for an unrestricted user, so it drops out of `and(...)` at no cost. The
 * columns may be SQL references, for queries over an aliased task table.
 */
export function taskVisibleCondition(
  scope: TaskScope | null,
  task: TaskColumns = taskColumns,
): SQL | undefined {
  if (!scope) return undefined;
  if (scope.unitIds?.length === 0) return sql`false`;

  return and(
    scope.assignedOnly ? sql`${task.assigneeId} = ${scope.userId}` : undefined,
    scope.unitIds
      ? sql`exists (select 1 from ${pegasusTaskUnitTable} where ${pegasusTaskUnitTable.taskId} = ${task.id} and ${inArray(pegasusTaskUnitTable.unitId, [...scope.unitIds])})`
      : undefined,
    outsideHiddenColumn(scope, task),
  );
}

/**
 * The same predicate for reads that span workspaces: a task is visible when
 * its workspace does not restrict the user or the workspace's scope admits it.
 */
export function tasksVisibleCondition(
  scopes: TaskScopes,
  task: TaskColumns & { workspaceId: SQLWrapper } = {
    ...taskColumns,
    workspaceId: projectTable.workspaceId,
  },
): SQL | undefined {
  if (scopes.size === 0) return undefined;

  return or(
    notInArray(sql`${task.workspaceId}`, [...scopes.keys()]),
    ...[...scopes].map(([workspaceId, scope]) =>
      and(
        sql`${task.workspaceId} = ${workspaceId}`,
        taskVisibleCondition(scope, task),
      ),
    ),
  );
}
