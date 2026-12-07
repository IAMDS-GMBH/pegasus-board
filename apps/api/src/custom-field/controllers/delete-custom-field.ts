import { eq } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../../database";
import {
  customFieldDefinitionTable,
  projectTable,
} from "../../database/schema";
import { publishEvent } from "../../events";
import { assertMayChangeDefinition } from "../hub-field-guard";

async function deleteCustomField(id: string, userId?: string) {
  const [field] = await db
    .select({
      name: customFieldDefinitionTable.name,
      hubDefined: customFieldDefinitionTable.hubDefined,
      hubManaged: customFieldDefinitionTable.hubManaged,
      projectId: customFieldDefinitionTable.projectId,
      workspaceId: projectTable.workspaceId,
    })
    .from(customFieldDefinitionTable)
    .innerJoin(
      projectTable,
      eq(projectTable.id, customFieldDefinitionTable.projectId),
    )
    .where(eq(customFieldDefinitionTable.id, id))
    .limit(1);

  if (!field) {
    throw new HTTPException(404, {
      message: "Custom field or project not found",
    });
  }

  assertMayChangeDefinition(userId, field);

  if (!field.workspaceId) {
    throw new HTTPException(400, {
      message: "The project is not associated with a workspace",
    });
  }

  const [deleted] = await db
    .delete(customFieldDefinitionTable)
    .where(eq(customFieldDefinitionTable.id, id))
    .returning();

  if (!deleted) {
    throw new HTTPException(404, {
      message: "Custom field not found",
    });
  }

  await publishEvent("project.updated", {
    projectId: field.projectId,
    customFieldsChanged: true,
  });

  return {
    ...deleted,
    workspaceId: field.workspaceId,
  };
}

export default deleteCustomField;
