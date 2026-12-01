import { eq } from "drizzle-orm";
import db, { schema } from "../database";

// Pegasus fork (PEGA-172): an entry column the project lacks hides nothing
// there. Usually a misconfigured Hub template, so the operator hears of it at
// the push, naming no user.
export async function warnUnknownEntryColumns(
  workspaceId: string,
  entryColumns: Iterable<string | null | undefined>,
): Promise<void> {
  const slugs = [...new Set(entryColumns)].filter((slug): slug is string =>
    Boolean(slug),
  );
  if (slugs.length === 0) return;
  const { projectTable, columnTable } = schema;
  const rows = await db
    .select({ projectId: projectTable.id, slug: columnTable.slug })
    .from(projectTable)
    .leftJoin(columnTable, eq(columnTable.projectId, projectTable.id))
    .where(eq(projectTable.workspaceId, workspaceId));
  const projectIds = new Set(rows.map((row) => row.projectId));
  for (const slug of slugs) {
    for (const projectId of projectIds) {
      if (rows.some((row) => row.projectId === projectId && row.slug === slug))
        continue;
      console.warn(
        `Pegasus entry column "${slug}" not found in project ${projectId} of workspace ${workspaceId}; it imposes no limit there.`,
      );
    }
  }
}
