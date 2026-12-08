import { and, eq, inArray } from "drizzle-orm";
import db from "../../database";
import { taskRelationTable, taskTable } from "../../database/schema";
import type { TaskScope } from "../../task-scope/task-scope";
import { taskVisibleCondition } from "../../task-scope/task-visible-condition";

/**
 * Every relation joining two tasks in the project.
 *
 * The per-task endpoint cannot serve a list view, which would otherwise need
 * one request per row. Relations reaching outside the project are excluded
 * rather than returned with a dangling end: the view can only render a task it
 * is already showing, and the id alone would expose a task the caller may not
 * be able to open.
 */
async function getProjectTaskRelations(
  projectId: string,
  // Pegasus fork (PEGA-6, PEGA-141): both ends must be inside the scope.
  scope: TaskScope | null,
) {
  const projectTaskIds = db
    .select({ id: taskTable.id })
    .from(taskTable)
    .where(
      and(eq(taskTable.projectId, projectId), taskVisibleCondition(scope)),
    );

  return db
    .select({
      id: taskRelationTable.id,
      sourceTaskId: taskRelationTable.sourceTaskId,
      targetTaskId: taskRelationTable.targetTaskId,
      relationType: taskRelationTable.relationType,
      createdAt: taskRelationTable.createdAt,
    })
    .from(taskRelationTable)
    .where(
      and(
        inArray(taskRelationTable.sourceTaskId, projectTaskIds),
        inArray(taskRelationTable.targetTaskId, projectTaskIds),
      ),
    );
}

export default getProjectTaskRelations;
