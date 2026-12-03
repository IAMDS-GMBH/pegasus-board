import { eq, inArray } from "drizzle-orm";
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

// PEGA-61: the same for the entry columns the Hub sends per card, checked in
// the card's own project, once per slug and project (a push holds up to
// 10,000 cards, so lookups go through sets and maps).
export async function warnUnknownTaskEntryColumns(
  tasks: ReadonlyArray<{ taskId: string; entryColumn?: string | null }>,
): Promise<void> {
  const slugOf = new Map(
    tasks.flatMap((task) =>
      task.entryColumn ? [[task.taskId, task.entryColumn] as const] : [],
    ),
  );
  if (slugOf.size === 0) return;
  const { taskTable, projectTable, columnTable } = schema;
  const cards = await db
    .select({
      taskId: taskTable.id,
      projectId: taskTable.projectId,
      workspaceId: projectTable.workspaceId,
    })
    .from(taskTable)
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .where(inArray(taskTable.id, [...slugOf.keys()]));
  const columns = await db
    .select({ projectId: columnTable.projectId, slug: columnTable.slug })
    .from(columnTable)
    .where(
      inArray(columnTable.projectId, [
        ...new Set(cards.map((card) => card.projectId)),
      ]),
    );
  const known = new Set(
    columns.map((c) => JSON.stringify([c.projectId, c.slug])),
  );

  const missing = new Map<
    string,
    { slug: string; projectId: string; workspaceId: string; cards: number }
  >();
  for (const { taskId, projectId, workspaceId } of cards) {
    const slug = slugOf.get(taskId) as string;
    const key = JSON.stringify([projectId, slug]);
    if (known.has(key)) continue;
    const entry = missing.get(key) ?? {
      slug,
      projectId,
      workspaceId,
      cards: 0,
    };
    entry.cards += 1;
    missing.set(key, entry);
  }
  for (const { slug, projectId, workspaceId, cards } of missing.values()) {
    console.warn(
      `Pegasus card entry column "${slug}" not found in project ${projectId} of workspace ${workspaceId}; it imposes no limit on ${cards} card(s) there.`,
    );
  }
}
