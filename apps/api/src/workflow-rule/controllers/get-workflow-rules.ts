import { and, eq } from "drizzle-orm";
import db from "../../database";
import { columnTable, workflowRuleTable } from "../../database/schema";
import { columnVisibleCondition } from "../../task-scope/column-visible-condition";
import type { TaskScope } from "../../task-scope/task-scope";

async function getWorkflowRules(
  projectId: string,
  // Pegasus fork (PEGA-170, PEGA-172): rules into hidden columns stay hidden.
  // Rules without a column stay visible: the condition is null-safe.
  scope: TaskScope | null = null,
) {
  const rules = await db
    .select({
      id: workflowRuleTable.id,
      projectId: workflowRuleTable.projectId,
      integrationType: workflowRuleTable.integrationType,
      eventType: workflowRuleTable.eventType,
      columnId: workflowRuleTable.columnId,
      columnName: columnTable.name,
      columnSlug: columnTable.slug,
      createdAt: workflowRuleTable.createdAt,
      updatedAt: workflowRuleTable.updatedAt,
    })
    .from(workflowRuleTable)
    .leftJoin(columnTable, eq(workflowRuleTable.columnId, columnTable.id))
    .where(
      and(
        eq(workflowRuleTable.projectId, projectId),
        columnVisibleCondition(scope),
      ),
    );

  return rules;
}

export default getWorkflowRules;
