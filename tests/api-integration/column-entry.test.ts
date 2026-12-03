import { randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";
import db, { schema } from "../../apps/api/src/database";
import { scopedReorderPayloads } from "../../apps/api/src/ws/scoped-reorder";
import { mockAuthenticatedSession } from "./helpers/auth";
import { resetTestDatabase } from "./helpers/database";
import { createProjectFixture } from "./helpers/fixtures";
import {
  type App,
  asUser,
  createHubScopeFixture,
  HUB_ROLE,
  HUB_ROLE_PERMISSION,
  type HubScopeFixture,
  LEAD_RIGHTS,
  type ScopeInput,
  type User,
} from "./helpers/hub-scope-fixture";

// Pegasus fork (PEGA-172): the Hub sends per member the first column they
// see (Board-Einstieg). Every column positioned before it in the same
// project, and every card in such a column, is hidden from the member like
// a restricted column (PEGA-170, column-restricted.test.ts). Owners,
// instance admins and the Hub's system account see everything.

// Background notifications would race the next test's TRUNCATE; their
// filtering is covered in notification-hub-scope.test.ts.
vi.mock(
  "../../apps/api/src/notification/controllers/create-notification",
  () => ({ default: vi.fn(async () => null) }),
);
vi.mock("../../apps/api/src/storage/s3", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getPrivateObject: vi.fn(async () => ({
    body: new Uint8Array([1, 2, 3]),
    contentType: "image/png",
    contentLength: 3,
  })),
}));
// Records events without a vi.fn, which setup's restoreAllMocks would reset.
const published = vi.hoisted(
  () => [] as Array<{ type: string; data: unknown }>,
);
vi.mock("../../apps/api/src/events", async (importOriginal) => {
  const events =
    await importOriginal<typeof import("../../apps/api/src/events")>();
  return {
    ...events,
    publishEvent: (
      type: string,
      data: unknown,
      options?: { waitForHandlers?: boolean },
    ) => {
      published.push({ type, data });
      return events.publishEvent(type, data, options);
    },
  };
});

beforeEach(async () => {
  published.length = 0;
  await resetTestDatabase();
});
afterEach(() => vi.unstubAllEnvs());

type Column = typeof schema.columnTable.$inferSelect;

function send(app: App, method: string, path: string, body?: unknown) {
  return app.request(`/api${path}`, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function addColumn(
  projectId: string,
  slug: string,
  position: number,
  flags: { name?: string; isLocked?: boolean; isRestricted?: boolean } = {},
) {
  const [column] = await db
    .insert(schema.columnTable)
    .values({ projectId, name: slug, slug, position, ...flags })
    .returning();
  return column;
}

async function putInColumn(taskId: string, column: Column) {
  await db
    .update(schema.taskTable)
    .set({ status: column.slug, columnId: column.id })
    .where(eq(schema.taskTable.id, taskId));
}

const statusOf = async (taskId: string) =>
  (
    await db.query.taskTable.findFirst({
      where: eq(schema.taskTable.id, taskId),
    })
  )?.status;

const INTAKE = [...LEAD_RIGHTS, "LEAD_READ_INTAKE"];

// Re-pushes the default snapshot with another scope for fkBD.
function pushFkBD(f: HubScopeFixture, scope: Partial<ScopeInput>) {
  return f.pushScopes(
    f.defaultScopes.map((s) =>
      s.email === "fk-bd@wwk.test" ? { ...s, ...scope } : s,
    ),
  );
}

// fkBD sees units U3 (L1, L2) and holds LEAD_READ_INTAKE, so only the entry
// column `beratung` limits them. The Bewerber-Pool keeps the fixture's
// columns (positions 0-3) before the Pegasus stages. Qualifizierung kept the
// slug `unbearbeitet` of the column it renamed. L1 waits there, L2 is in
// Beratung. The second project has `beratung` at another position, the third
// has no such column.
async function setup() {
  const f = await createHubScopeFixture();
  const eingang = await addColumn(f.project.id, "eingang", 10, {
    isLocked: true,
    isRestricted: true,
  });
  const pool = await addColumn(f.project.id, "pegasus-pool", 11, {
    isRestricted: true,
  });
  const qualifizierung = await addColumn(f.project.id, "unbearbeitet", 12, {
    name: "Qualifizierung",
  });
  const beratung = await addColumn(f.project.id, "beratung", 13);
  const abschluss = await addColumn(f.project.id, "abschluss", 14);
  await putInColumn(f.tasks.L1.id, qualifizierung);
  await putInColumn(f.tasks.L2.id, beratung);

  const other = await createProjectFixture({
    workspaceId: f.workspace.id,
    slug: "other",
  });
  const vorab = await addColumn(other.project.id, "vorab", 20);
  await addColumn(other.project.id, "beratung", 21);
  const third = await createProjectFixture({
    workspaceId: f.workspace.id,
    slug: "third",
  });

  await pushFkBD(f, { permissions: INTAKE, entryColumn: "beratung" });
  return {
    f,
    other,
    third,
    eingang,
    pool,
    qualifizierung,
    beratung,
    abschluss,
    vorab,
  };
}

type Fixture = Awaited<ReturnType<typeof setup>>;

const DEFAULT_SLUGS = ["to-do", "in-progress", "in-review", "done"];
const BEFORE_ENTRY = [
  ...DEFAULT_SLUGS,
  "eingang",
  "pegasus-pool",
  "unbearbeitet",
];

async function board(f: HubScopeFixture, app: App, projectId = f.project.id) {
  const response = await app.request(`/api/task/tasks/${projectId}`);
  expect(response.status).toBe(200);
  const body = (await response.json()) as {
    data: {
      columns: Array<{ slug: string; tasks: Array<{ id: string }> }>;
    };
    pagination: { total: number };
  };
  const ids = body.data.columns.flatMap((c) => c.tasks.map((t) => t.id));
  return {
    slugs: body.data.columns.map((c) => c.slug),
    names: f.namesOf(ids),
    total: body.pagination.total,
  };
}

describe("entry column", () => {
  describe("reads of a member with an entry column", () => {
    it("shows neither the columns before the entry column nor their cards on the board", async () => {
      const { f } = await setup();

      const seen = await board(f, asUser(f.users.fkBD));

      expect(seen.slugs).toEqual(["beratung", "abschluss"]);
      expect(seen.names).toEqual(["L2"]);
      expect(seen.total).toBe(1);
    });

    it("leaves the columns before the entry column out of the column list", async () => {
      const { f } = await setup();

      const response = await asUser(f.users.fkBD).request(
        `/api/column/${f.project.id}`,
      );

      expect(response.status).toBe(200);
      expect(
        ((await response.json()) as Array<{ slug: string }>).map((c) => c.slug),
      ).toEqual(["beratung", "abschluss"]);
    });

    it("measures the entry column in each project on its own", async () => {
      const { f, other, third } = await setup();
      const app = asUser(f.users.fkBD);

      expect((await board(f, app, other.project.id)).slugs).toEqual([
        "beratung",
      ]);
      expect((await board(f, app, third.project.id)).slugs).toEqual(
        DEFAULT_SLUGS,
      );
    });

    it("answers 404 for a card before the entry column by id, link, description, history and comments", async () => {
      const { f } = await setup();
      const app = asUser(f.users.fkBD);
      const L1 = f.tasks.L1;

      for (const path of [
        `/api/task/${L1.id}`,
        `/api/task/by-ticket-id/BEW-${L1.number}`,
        `/api/task/${L1.id}/description?offset=0`,
        `/api/activity/${L1.id}`,
        `/api/comment/${L1.id}`,
      ]) {
        expect((await app.request(path)).status, path).toBe(404);
      }
      expect((await app.request(`/api/task/${f.tasks.L2.id}`)).status).toBe(
        200,
      );
    });

    it("finds no card before the entry column by title, short id or comment", async () => {
      const { f } = await setup();
      for (const name of ["L1", "L2"] as const) {
        await db.insert(schema.activityTable).values({
          taskId: f.tasks[name].id,
          userId: f.owner.id,
          type: "comment",
          content: `Rückruf ${name}`,
        });
      }
      const app = asUser(f.users.fkBD);
      const search = async (q: string, type: string) =>
        (
          (await (
            await app.request(
              `/api/search?q=${encodeURIComponent(q)}&type=${type}&workspaceId=${f.workspace.id}`,
            )
          ).json()) as { results: Array<{ id: string; content?: string }> }
        ).results;

      expect(
        f.namesOf((await search("Lead", "tasks")).map((r) => r.id)),
      ).toEqual(["L2"]);
      expect(await search(`BEW-${f.tasks.L1.number}`, "tasks")).toEqual([]);
      expect(
        (await search("Rückruf", "comments")).map((r) => r.content),
      ).toEqual(["Rückruf L2"]);
    });

    it("counts no card before the entry column in the project statistics", async () => {
      const { f } = await setup();

      const response = await asUser(f.users.fkBD).request(
        `/api/project?workspaceId=${f.workspace.id}`,
      );

      expect(response.status).toBe(200);
      const projects = (await response.json()) as Array<{
        id: string;
        statistics: { totalTasks: number };
      }>;
      expect(
        projects.find((p) => p.id === f.project.id)?.statistics.totalTasks,
      ).toBe(1);
    });

    it("leaves own cards before the entry column out of My tasks and its badge", async () => {
      const { f } = await setup();
      for (const name of ["L1", "L2"] as const) {
        await db
          .update(schema.taskTable)
          .set({ userId: f.users.fkBD.id })
          .where(eq(schema.taskTable.id, f.tasks[name].id));
      }
      const app = asUser(f.users.fkBD);

      const list = await app.request(
        `/api/task/assigned?workspaceId=${f.workspace.id}`,
      );
      const badge = await app.request(
        `/api/task/assigned?workspaceId=${f.workspace.id}&countOnly=true`,
      );

      expect(list.status).toBe(200);
      const body = (await list.json()) as {
        tasks: Array<{ id: string }>;
        total: number;
      };
      expect(f.namesOf(body.tasks.map((t) => t.id))).toEqual(["L2"]);
      expect(body.total).toBe(1);
      expect(((await badge.json()) as { total: number }).total).toBe(1);
    });

    it("counts no subtask and shows no relation before the entry column", async () => {
      const { f } = await setup();
      for (const relationType of ["subtask", "related"]) {
        await db.insert(schema.taskRelationTable).values({
          sourceTaskId: f.tasks.L2.id,
          targetTaskId: f.tasks.L1.id,
          relationType,
        });
      }
      const app = asUser(f.users.fkBD);

      const task = (await (
        await app.request(`/api/task/${f.tasks.L2.id}?view=board`)
      ).json()) as { subtaskCounts?: { total: number } };
      const relations = (await (
        await app.request(`/api/task-relation/${f.tasks.L2.id}`)
      ).json()) as unknown[];

      expect(task.subtaskCounts?.total ?? 0).toBe(0);
      expect(relations).toEqual([]);
    });

    it("hides moves through columns before the entry column from the history and the workspace feed", async () => {
      const { f } = await setup();
      const L2 = f.tasks.L2.id;
      await db.insert(schema.activityTable).values([
        {
          taskId: L2,
          userId: f.owner.id,
          type: "status_changed",
          eventData: { oldStatus: "eingang", newStatus: "unbearbeitet" },
        },
        {
          taskId: L2,
          userId: f.owner.id,
          type: "status_changed",
          eventData: { oldStatus: "unbearbeitet", newStatus: "beratung" },
        },
        {
          taskId: L2,
          userId: f.owner.id,
          type: "status_changed",
          eventData: { oldStatus: "beratung", newStatus: "abschluss" },
        },
        { taskId: L2, userId: f.owner.id, type: "comment", content: "Anruf" },
      ]);
      const typesOf = async (app: App, path: string) => {
        const response = await app.request(path);
        expect(response.status, path).toBe(200);
        return (
          (await response.json()) as Array<{
            type: string;
            eventData: { newStatus?: string } | null;
          }>
        )
          .map((a) => `${a.type}:${a.eventData?.newStatus ?? ""}`)
          .sort();
      };

      const leader = asUser(f.users.fkBD);
      expect(await typesOf(leader, `/api/activity/${L2}`)).toEqual([
        "comment:",
        "status_changed:abschluss",
      ]);
      expect(
        await typesOf(leader, `/api/activity/workspace/${f.workspace.id}`),
      ).toEqual(["comment:", "status_changed:abschluss"]);
      expect(
        await typesOf(asUser(f.owner), `/api/activity/${L2}`),
      ).toHaveLength(4);
    });

    it("finds no moves through columns before the entry column in the activity search", async () => {
      const { f } = await setup();
      await db.insert(schema.activityTable).values({
        taskId: f.tasks.L2.id,
        userId: f.owner.id,
        type: "status_changed",
        eventData: { oldStatus: "unbearbeitet", newStatus: "beratung" },
      });
      const search = async (user: User) =>
        (
          (await (
            await asUser(user).request(
              `/api/search?q=beratung&type=activities&workspaceId=${f.workspace.id}`,
            )
          ).json()) as { results: unknown[] }
        ).results;

      expect(await search(f.users.fkBD)).toEqual([]);
      expect(await search(f.owner)).toHaveLength(1);
    });

    it("serves no attachment of a card before the entry column", async () => {
      const { f } = await setup();
      const [asset] = await db
        .insert(schema.assetTable)
        .values({
          workspaceId: f.workspace.id,
          projectId: f.project.id,
          taskId: f.tasks.L1.id,
          objectKey: randomUUID(),
          filename: "lebenslauf.png",
          mimeType: "image/png",
          size: 3,
          surface: "comment",
          createdBy: f.owner.id,
        })
        .returning();

      expect(
        (await asUser(f.users.fkBD).request(`/api/asset/${asset.id}`)).status,
      ).toBe(404);
      expect(
        (await asUser(f.owner).request(`/api/asset/${asset.id}`)).status,
      ).toBe(200);
    });

    it("exports no card before the entry column", async () => {
      const { f } = await setup();

      const response = await asUser(f.users.fkBD).request(
        `/api/task/export/${f.project.id}`,
      );

      expect(response.status).toBe(200);
      const body = (await response.json()) as {
        tasks: Array<{ title: string }>;
      };
      expect(body.tasks.map((t) => t.title)).toEqual(["Lead L2"]);
    });

    it("returns no field value of a card before the entry column", async () => {
      const { f } = await setup();
      const [field] = await db
        .insert(schema.customFieldDefinitionTable)
        .values({ projectId: f.project.id, name: "Telefon", type: "text" })
        .returning();
      for (const name of ["L1", "L2"] as const) {
        await db.insert(schema.customFieldValueTable).values({
          taskId: f.tasks[name].id,
          fieldId: field.id,
          value: `tel-${name}`,
        });
      }

      const response = await asUser(f.users.fkBD).request(
        `/api/custom-field/project/${f.project.id}/values`,
      );

      expect(response.status).toBe(200);
      expect(
        f.namesOf(
          ((await response.json()) as Array<{ taskId: string }>).map(
            (v) => v.taskId,
          ),
        ),
      ).toEqual(["L2"]);
    });

    it("hides workflow rules into columns before the entry column", async () => {
      const x = await setup();
      for (const column of [x.qualifizierung, x.beratung]) {
        await db.insert(schema.workflowRuleTable).values({
          projectId: x.f.project.id,
          integrationType: "github",
          eventType: `event-${column.slug}`,
          columnId: column.id,
        });
      }

      const response = await asUser(x.f.users.fkBD).request(
        `/api/workflow-rule/${x.f.project.id}`,
      );

      expect(response.status).toBe(200);
      expect(
        ((await response.json()) as Array<{ columnSlug: string }>).map(
          (r) => r.columnSlug,
        ),
      ).toEqual(["beratung"]);
    });

    it("answers 404 when a member who may manage columns edits or deletes one before the entry column", async () => {
      const x = await setup();
      await db
        .update(schema.workspaceRoleTable)
        .set({
          permission: JSON.stringify({
            ...HUB_ROLE_PERMISSION,
            project: ["read", "update"],
          }),
        })
        .where(
          and(
            eq(schema.workspaceRoleTable.workspaceId, x.f.workspace.id),
            eq(schema.workspaceRoleTable.role, HUB_ROLE),
          ),
        );
      const app = asUser(x.f.users.fkBD);

      const edited = await send(app, "PUT", `/column/${x.qualifizierung.id}`, {
        name: "Umbenannt",
      });
      const deleted = await send(
        app,
        "DELETE",
        `/column/${x.f.columns.done.id}`,
      );
      const visible = await send(app, "PUT", `/column/${x.abschluss.id}`, {
        name: "Abschluss",
      });

      expect(edited.status).toBe(404);
      expect(deleted.status).toBe(404);
      expect(visible.status).toBe(200);
      const qualifizierung = await db.query.columnTable.findFirst({
        where: eq(schema.columnTable.id, x.qualifizierung.id),
      });
      expect(qualifizierung?.name).toBe("Qualifizierung");
    });

    it("sends a reorder naming a card before the entry column as a plain refresh", async () => {
      const { f } = await setup();
      const message = {
        type: "TASKS_REORDERED",
        projectId: f.project.id,
        tasks: [
          { id: f.tasks.L1.id, position: 1, status: "unbearbeitet" },
          { id: f.tasks.L2.id, position: 2, status: "beratung" },
        ],
      };

      const payloads = await scopedReorderPayloads(
        f.workspace.id,
        [f.owner.id, f.users.fkBD.id],
        message,
      );
      const visibleOnly = await scopedReorderPayloads(
        f.workspace.id,
        [f.users.fkBD.id],
        { ...message, tasks: [message.tasks[1]] },
      );

      expect(payloads.has(f.owner.id)).toBe(false);
      expect(JSON.parse(payloads.get(f.users.fkBD.id) ?? "null")).toEqual({
        type: "PROJECT_UPDATED",
        projectId: f.project.id,
      });
      expect(visibleOnly.size).toBe(0);
    });
  });

  describe("which columns the entry column hides", () => {
    it("matches the entry column by the slug a renamed column kept", async () => {
      const { f } = await setup();
      await pushFkBD(f, { permissions: INTAKE, entryColumn: "unbearbeitet" });

      const seen = await board(f, asUser(f.users.fkBD));

      expect(seen.slugs).toEqual(["unbearbeitet", "beratung", "abschluss"]);
      expect(seen.names).toEqual(["L1", "L2"]);
    });

    it("imposes no limit for a slug the project does not have and warns at the push", async () => {
      const { f, third } = await setup();
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      await pushFkBD(f, { permissions: INTAKE, entryColumn: "gibt-es-nicht" });

      const seen = await board(f, asUser(f.users.fkBD));

      expect(seen.slugs).toEqual([...BEFORE_ENTRY, "beratung", "abschluss"]);
      expect(seen.names).toEqual(["L1", "L2"]);
      const warned = warn.mock.calls.map((args) => args.join(" ")).join("\n");
      for (const projectId of [f.project.id, third.project.id]) {
        expect(warned).toContain(projectId);
      }
      expect(warned).toContain("gibt-es-nicht");
      expect(warned).not.toContain("fk-bd@wwk.test");
    });

    it("hides restricted columns after the entry column from a member without LEAD_READ_INTAKE", async () => {
      const { f } = await setup();
      await pushFkBD(f, {
        permissions: LEAD_RIGHTS,
        entryColumn: "in-progress",
      });

      const seen = await board(f, asUser(f.users.fkBD));

      expect(seen.slugs).toEqual([
        "in-progress",
        "in-review",
        "done",
        "unbearbeitet",
        "beratung",
        "abschluss",
      ]);
    });

    it("applies a new entry column from the next request on, without a new session", async () => {
      const { f } = await setup();
      const app = asUser(f.users.fkBD);
      expect((await board(f, app)).names).toEqual(["L2"]);

      await pushFkBD(f, { permissions: INTAKE, entryColumn: "unbearbeitet" });
      // The push signed in as the owner; the same session of fkBD comes back.
      mockAuthenticatedSession(f.users.fkBD);

      expect((await board(f, app)).names).toEqual(["L1", "L2"]);
    });
  });

  describe("putting a card into a column before the entry column", () => {
    const fullUpdate = (x: Fixture, status: string) => ({
      title: "Lead",
      priority: "medium",
      status,
      projectId: x.f.project.id,
      position: 1,
    });

    const REFUSED: Array<
      [string, (x: Fixture, app: App) => Promise<Response>]
    > = [
      [
        "updateTaskStatus",
        (x, app) =>
          send(app, "PUT", `/task/status/${x.f.tasks.L2.id}`, {
            status: "unbearbeitet",
          }),
      ],
      [
        "updateTask",
        (x, app) =>
          send(app, "PUT", `/task/${x.f.tasks.L2.id}`, fullUpdate(x, "to-do")),
      ],
      [
        "reorderTasks",
        (x, app) =>
          send(app, "POST", "/task/reorder", {
            projectId: x.f.project.id,
            tasks: [
              { id: x.f.tasks.L2.id, position: 1, status: "pegasus-pool" },
            ],
          }),
      ],
      [
        "bulk updateStatus",
        (x, app) =>
          send(app, "PATCH", "/task/bulk", {
            taskIds: [x.f.tasks.L2.id],
            operation: "updateStatus",
            value: "unbearbeitet",
          }),
      ],
      [
        "moveTask into a column before the entry column of another project",
        (x, app) =>
          send(app, "PUT", `/task/move/${x.f.tasks.L2.id}`, {
            destinationProjectId: x.other.project.id,
            destinationStatus: "vorab",
          }),
      ],
      [
        "createTask",
        (x, app) =>
          send(app, "POST", `/task/${x.f.project.id}`, {
            title: "Neu",
            description: "",
            priority: "medium",
            status: "unbearbeitet",
          }),
      ],
      [
        "createTask in a column that is also locked",
        (x, app) =>
          send(app, "POST", `/task/${x.f.project.id}`, {
            title: "Neu",
            description: "",
            priority: "medium",
            status: "eingang",
          }),
      ],
      [
        "importTasks",
        (x, app) =>
          send(app, "POST", `/task/import/${x.f.project.id}`, {
            tasks: [
              { title: "Neu", status: "beratung" },
              { title: "Neu 2", status: "unbearbeitet" },
            ],
          }),
      ],
    ];

    it.each(REFUSED)(
      "refuses %s like an unknown status",
      async (_name, request) => {
        const x = await setup();
        const before = await db.$count(schema.taskTable);

        const response = await request(x, asUser(x.f.users.fkBD));

        expect(response.status).toBe(400);
        const text = await response.text();
        expect(text).toContain("Invalid status");
        expect(text).not.toContain("COLUMN_LOCKED");
        expect(await statusOf(x.f.tasks.L2.id)).toBe("beratung");
        expect(await db.$count(schema.taskTable)).toBe(before);
      },
    );

    it("moves a card into the entry column and the columns after it", async () => {
      const x = await setup();
      const app = asUser(x.f.users.fkBD);

      const moved = await send(app, "PUT", `/task/status/${x.f.tasks.L2.id}`, {
        status: "abschluss",
      });

      expect(moved.status, await moved.clone().text()).toBe(200);
      expect(await statusOf(x.f.tasks.L2.id)).toBe("abschluss");
    });

    it("answers 404 to taking a hidden card out of a column before the entry column", async () => {
      const x = await setup();

      const response = await send(
        asUser(x.f.users.fkBD),
        "PUT",
        `/task/status/${x.f.tasks.L1.id}`,
        { status: "beratung" },
      );

      expect(response.status).toBe(404);
      expect(await statusOf(x.f.tasks.L1.id)).toBe("unbearbeitet");
    });
  });

  describe("who sees everything", () => {
    const SEES_ALL: Array<[string, (f: HubScopeFixture) => Promise<User>]> = [
      ["the owner", async (f) => f.owner],
      [
        "an instance admin",
        async (f) => {
          await db
            .update(schema.userTable)
            .set({ role: "admin" })
            .where(eq(schema.userTable.id, f.users.noRow.id));
          return f.users.noRow;
        },
      ],
      [
        "the Hub's system account, even with an entry column in the snapshot",
        async (f) => {
          vi.stubEnv("PEGASUS_HUB_USER_ID", f.users.fkBD.id);
          return f.users.fkBD;
        },
      ],
    ];

    it.each(SEES_ALL)(
      "shows %s every column and lets them move a card before the entry column",
      async (_name, who) => {
        const x = await setup();
        const app = asUser(await who(x.f));

        const seen = await board(x.f, app);
        expect(seen.slugs).toEqual([...BEFORE_ENTRY, "beratung", "abschluss"]);
        expect(seen.names).toEqual(expect.arrayContaining(["L1", "L2"]));

        const moved = await send(
          app,
          "PUT",
          `/task/status/${x.f.tasks.L2.id}`,
          { status: "unbearbeitet" },
        );
        expect(moved.status, await moved.clone().text()).toBe(200);
        expect(await statusOf(x.f.tasks.L2.id)).toBe("unbearbeitet");
      },
    );

    it("does not limit a member whose snapshot entry has no entry column", async () => {
      const { f } = await setup();
      await pushFkBD(f, { permissions: INTAKE, entryColumn: null });

      const seen = await board(f, asUser(f.users.fkBD));

      expect(seen.slugs).toEqual([...BEFORE_ENTRY, "beratung", "abschluss"]);
    });
  });

  describe("live updates after a snapshot", () => {
    const scopeEvents = () =>
      published.filter((event) => event.type === "pegasus_scope.updated");

    const CHANGES: Array<[string, Partial<ScopeInput>]> = [
      ["entry column", { permissions: INTAKE, entryColumn: "abschluss" }],
      ["units", { permissions: INTAKE, entryColumn: "beratung", unitIds: [] }],
      [
        "mode",
        {
          permissions: INTAKE,
          entryColumn: "beratung",
          mode: "all",
          unitIds: [],
        },
      ],
      ["rights", { permissions: LEAD_RIGHTS, entryColumn: "beratung" }],
    ];

    it.each(CHANGES)(
      "announces a changed %s to the member it concerns",
      async (_name, scope) => {
        const { f } = await setup();
        published.length = 0;

        await pushFkBD(f, scope);

        expect(scopeEvents()).toEqual([
          {
            type: "pegasus_scope.updated",
            data: { workspaceId: f.workspace.id, userIds: [f.users.fkBD.id] },
          },
        ]);
      },
    );

    it("announces nothing when the snapshot did not change", async () => {
      const { f } = await setup();
      published.length = 0;

      await pushFkBD(f, { permissions: INTAKE, entryColumn: "beratung" });

      expect(scopeEvents()).toEqual([]);
    });

    it("announces a member who was dropped from the snapshot", async () => {
      const { f } = await setup();
      published.length = 0;

      await f.pushScopes(
        f.defaultScopes.filter((s) => s.email !== "fk-bd@wwk.test"),
      );

      expect(scopeEvents()).toEqual([
        {
          type: "pegasus_scope.updated",
          data: { workspaceId: f.workspace.id, userIds: [f.users.fkBD.id] },
        },
      ]);
    });
  });
});
