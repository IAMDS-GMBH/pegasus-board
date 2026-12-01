import { eq } from "drizzle-orm";
import { schema } from "../database";
import type { DbOrTx } from "../project-access/db-or-tx";
import { changedScopeEmails } from "./changed-scope-emails";
import type { UserScopeInput } from "./schema";

// Pegasus fork (PEGA-172): the emails whose scope a snapshot changes against
// the stored one, or `"all"` on the first snapshot, which hands every member
// to the Hub. Runs inside the replace transaction, before the delete.
export async function diffStoredScopes(
  tx: DbOrTx,
  workspaceId: string,
  users: readonly UserScopeInput[],
): Promise<string[] | "all"> {
  const [managed] = await tx
    .select({ workspaceId: schema.pegasusWorkspaceTable.workspaceId })
    .from(schema.pegasusWorkspaceTable)
    .where(eq(schema.pegasusWorkspaceTable.workspaceId, workspaceId))
    .limit(1);
  if (!managed) return "all";

  const scopes = await tx
    .select()
    .from(schema.pegasusUserScopeTable)
    .where(eq(schema.pegasusUserScopeTable.workspaceId, workspaceId));
  const units = await tx
    .select()
    .from(schema.pegasusUserScopeUnitTable)
    .where(eq(schema.pegasusUserScopeUnitTable.workspaceId, workspaceId));
  return changedScopeEmails(
    scopes.map((scope) => ({
      ...scope,
      unitIds: units
        .filter((unit) => unit.email === scope.email)
        .map((unit) => unit.unitId),
    })),
    users,
  );
}
