import { and, eq } from "drizzle-orm";
import type { Context, Next } from "hono";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import { columnTable } from "../database/schema";
import { columnVisibleCondition } from "./column-visible-condition";
import { resolveTaskScope } from "./resolve-task-scope";

/**
 * Pegasus fork (PEGA-170, PEGA-172): middleware for routes on one column
 * (`:id`). A column hidden from the member (restricted, or before their entry
 * column) answers 404, as if it did not exist. Runs after
 * `workspaceAccess.fromColumn`.
 */
export async function requireColumnVisible(c: Context, next: Next) {
  const visible = columnVisibleCondition(await resolveTaskScope(c));
  if (visible) {
    const [column] = await db
      .select({ id: columnTable.id })
      .from(columnTable)
      .where(and(eq(columnTable.id, c.req.param("id") ?? ""), visible))
      .limit(1);
    if (!column) throw new HTTPException(404, { message: "Column not found" });
  }
  return next();
}
