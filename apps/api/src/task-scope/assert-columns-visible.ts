import { and, inArray } from "drizzle-orm";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import type { TouchedColumn } from "../column-lock/column-change";
import db from "../database";
import { columnTable } from "../database/schema";
import { columnHiddenCondition } from "./column-hidden-condition";
import { resolveTaskScope } from "./resolve-task-scope";

/**
 * Pegasus fork (PEGA-170, PEGA-172): a member may not put a card into a
 * column hidden from them (restricted, or before their entry column).
 * Answers like an unknown status, so the column stays invisible. Cards in a
 * hidden column are already hidden from them (404), so only destinations are
 * checked.
 */
export async function assertColumnsVisible(
  c: Context,
  touched: readonly TouchedColumn[],
): Promise<void> {
  const targets = touched.filter((t) => t.into);
  if (targets.length === 0) return;
  const isHidden = columnHiddenCondition(
    await resolveTaskScope(c),
    columnTable,
  );
  if (!isHidden) return;

  const hidden = await db
    .select({ projectId: columnTable.projectId, slug: columnTable.slug })
    .from(columnTable)
    .where(
      and(
        isHidden,
        inArray(columnTable.projectId, [
          ...new Set(targets.map((t) => t.projectId)),
        ]),
        inArray(columnTable.slug, [...new Set(targets.map((t) => t.slug))]),
      ),
    );
  const hit = targets.find((t) =>
    hidden.some(
      (column) => column.projectId === t.projectId && column.slug === t.slug,
    ),
  );
  if (hit) {
    throw new HTTPException(400, { message: `Invalid status "${hit.slug}"` });
  }
}
