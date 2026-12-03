import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";
import db, { schema } from "../../apps/api/src/database";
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
  type TaskName,
  type User,
} from "./helpers/hub-scope-fixture";

// Pegasus fork (PEGA-61, Paketweg): the Hub sends per card the first column
// in which it is shown to users who follow the card (its campaign's Paket),
// and per user whether they follow it. Such a member does not see a card
// while it sits before its own entry column; the columns stay visible. A
// member's own entry column (PEGA-172, column-entry.test.ts) wins.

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

async function addColumn(projectId: string, slug: string, position: number) {
  const [column] = await db
    .insert(schema.columnTable)
    .values({ projectId, name: slug, slug, position })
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

// Re-pushes the default snapshot with another scope for fkBD.
function pushFkBD(f: HubScopeFixture, scope: Partial<ScopeInput>) {
  return f.pushScopes(
    f.defaultScopes.map((s) =>
      s.email === "fk-bd@wwk.test" ? { ...s, ...scope } : s,
    ),
  );
}

const FOLLOWS_CARD: Partial<ScopeInput> = {
  mode: "all",
  unitIds: [],
  permissions: [...LEAD_RIGHTS, "LEAD_READ_INTAKE"],
  entryFromCard: true,
};

// Where each card sits and the entry column the Hub sends for it. N0 has no
// unit row, L4 a row without an entry column, L5 a slug the project lacks.
const CARDS: Record<
  TaskName,
  { column: string; unitId: string | null; entryColumn?: string }
> = {
  L1: { column: "qualifizierung", unitId: "U3", entryColumn: "in-kontakt" },
  L2: { column: "in-kontakt", unitId: "U3", entryColumn: "in-kontakt" },
  L3: { column: "terminiert", unitId: "U4", entryColumn: "in-kontakt" },
  L4: { column: "qualifizierung", unitId: "U6" },
  L5: { column: "qualifizierung", unitId: "U2", entryColumn: "gibt-es-nicht" },
  L6: { column: "in-kontakt", unitId: "U8", entryColumn: "terminiert" },
  M1: { column: "to-do", unitId: "V3" },
  N0: { column: "qualifizierung", unitId: null },
};

const ALL_CARDS = Object.keys(CARDS).sort();
const FOLLOWER_SEES = ["L2", "L3", "L4", "L5", "M1", "N0"];

function putTaskUnits(
  f: HubScopeFixture,
  tasks: Array<{ taskId: string; unitId: string; entryColumn?: string }>,
) {
  return send(
    asUser(f.owner),
    "PUT",
    `/pegasus-visibility/workspace/${f.workspace.id}/tasks`,
    { tasks },
  );
}

// fkBD sees every unit and holds LEAD_READ_INTAKE, so only the cards' entry
// columns limit them. The fixture's columns (positions 0-3) come before the
// Paketweg stages. The second project has the stages in the same order.
async function setup() {
  const f = await createHubScopeFixture();
  const columns = {
    "to-do": f.columns.todo,
    qualifizierung: await addColumn(f.project.id, "qualifizierung", 10),
    "in-kontakt": await addColumn(f.project.id, "in-kontakt", 11),
    terminiert: await addColumn(f.project.id, "terminiert", 12),
  } as Record<string, Column>;
  const names = Object.keys(CARDS) as TaskName[];
  for (const name of names) {
    await putInColumn(f.tasks[name].id, columns[CARDS[name].column]);
  }
  const pushed = await putTaskUnits(
    f,
    names.flatMap((name) => {
      const { unitId, entryColumn } = CARDS[name];
      return unitId ? [{ taskId: f.tasks[name].id, unitId, entryColumn }] : [];
    }),
  );
  expect(pushed.status).toBe(200);

  const other = await createProjectFixture({
    workspaceId: f.workspace.id,
    slug: "other",
  });
  await addColumn(other.project.id, "qualifizierung", 20);
  await addColumn(other.project.id, "in-kontakt", 21);

  await pushFkBD(f, FOLLOWS_CARD);
  return { f, columns, other };
}

type Fixture = Awaited<ReturnType<typeof setup>>;

async function board(f: HubScopeFixture, app: App) {
  const response = await app.request(`/api/task/tasks/${f.project.id}`);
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

const ALL_SLUGS = [
  "to-do",
  "in-progress",
  "in-review",
  "done",
  "qualifizierung",
  "in-kontakt",
  "terminiert",
];

describe("card entry column", () => {
  describe("which cards a member following the card sees", () => {
    it("hides a card before its entry column and shows it at and after it, with every column", async () => {
      const { f } = await setup();

      const seen = await board(f, asUser(f.users.fkBD));

      expect(seen.slugs).toEqual(ALL_SLUGS);
      expect(seen.names).not.toContain("L1");
      expect(seen.names).not.toContain("L6");
      expect(seen.names).toEqual(expect.arrayContaining(["L2", "L3"]));
      expect(seen.total).toBe(FOLLOWER_SEES.length);
    });

    it("shows a card without a unit row, without an entry column, or with a slug the project lacks", async () => {
      const { f } = await setup();

      const seen = await board(f, asUser(f.users.fkBD));

      expect(seen.names).toEqual(FOLLOWER_SEES);
    });

    it("shows the card once it reaches its entry column", async () => {
      const { f, columns } = await setup();
      const app = asUser(f.users.fkBD);
      expect((await app.request(`/api/task/${f.tasks.L1.id}`)).status).toBe(
        404,
      );

      await putInColumn(f.tasks.L1.id, columns["in-kontakt"]);

      expect((await app.request(`/api/task/${f.tasks.L1.id}`)).status).toBe(
        200,
      );
    });

    it("lets the member's own entry column win over the cards'", async () => {
      const { f } = await setup();
      await pushFkBD(f, { ...FOLLOWS_CARD, entryColumn: "qualifizierung" });

      const seen = await board(f, asUser(f.users.fkBD));

      expect(seen.slugs).toEqual([
        "qualifizierung",
        "in-kontakt",
        "terminiert",
      ]);
      expect(seen.names).toEqual(["L1", "L2", "L3", "L4", "L5", "L6", "N0"]);
    });

    it("does not follow the cards for a member without entryFromCard", async () => {
      const { f } = await setup();
      await pushFkBD(f, { ...FOLLOWS_CARD, entryFromCard: false });

      expect((await board(f, asUser(f.users.fkBD))).names).toEqual(ALL_CARDS);
    });

    it("does not follow the cards in a workspace the Hub no longer manages", async () => {
      const { f } = await setup();
      await db
        .delete(schema.pegasusWorkspaceTable)
        .where(eq(schema.pegasusWorkspaceTable.workspaceId, f.workspace.id));

      expect((await board(f, asUser(f.users.fkBD))).names).toEqual(ALL_CARDS);
    });

    it.each([
      ["the owner", (f: HubScopeFixture) => f.owner],
      [
        "the Hub's system account, even with entryFromCard in the snapshot",
        (f: HubScopeFixture) => {
          vi.stubEnv("PEGASUS_HUB_USER_ID", f.users.fkBD.id);
          return f.users.fkBD;
        },
      ],
    ])("shows %s every card", async (_name, who) => {
      const { f } = await setup();

      expect((await board(f, asUser(who(f)))).names).toEqual(ALL_CARDS);
    });
  });

  describe("reads of a member following the card", () => {
    it("answers 404 for a card before its entry column by id, ticket id, history and comments", async () => {
      const { f } = await setup();
      const app = asUser(f.users.fkBD);
      const L1 = f.tasks.L1;

      for (const path of [
        `/api/task/${L1.id}`,
        `/api/task/by-ticket-id/BEW-${L1.number}`,
        `/api/activity/${L1.id}`,
        `/api/comment/${L1.id}`,
      ]) {
        expect((await app.request(path)).status, path).toBe(404);
      }
    });

    it("finds no card before its entry column by title or comment", async () => {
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
      ).toEqual(FOLLOWER_SEES);
      expect(
        (await search("Rückruf", "comments")).map((r) => r.content),
      ).toEqual(["Rückruf L2"]);
    });

    it("leaves own cards before their entry column out of My tasks", async () => {
      const { f } = await setup();
      for (const name of ["L1", "L2"] as const) {
        await db
          .update(schema.taskTable)
          .set({ userId: f.users.fkBD.id })
          .where(eq(schema.taskTable.id, f.tasks[name].id));
      }

      const response = await asUser(f.users.fkBD).request(
        `/api/task/assigned?workspaceId=${f.workspace.id}`,
      );

      expect(response.status).toBe(200);
      const body = (await response.json()) as {
        tasks: Array<{ id: string }>;
        total: number;
      };
      expect(f.namesOf(body.tasks.map((t) => t.id))).toEqual(["L2"]);
      expect(body.total).toBe(1);
    });

    it("serves no attachment of a card before its entry column", async () => {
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

    it("refuses the calendar feed like any restricted view", async () => {
      const { f } = await setup();
      await db
        .update(schema.workspaceRoleTable)
        .set({
          permission: JSON.stringify({
            ...HUB_ROLE_PERMISSION,
            project: ["read", "share"],
          }),
        })
        .where(eq(schema.workspaceRoleTable.role, HUB_ROLE));

      const response = await asUser(f.users.fkBD).request(
        `/api/calendar-feed/project/${f.project.id}`,
      );

      expect(response.status).toBe(403);
      expect(await response.text()).toContain("restricted task visibility");
    });

    it("hides moves through columns before the card's entry column from its history and the workspace feed", async () => {
      const { f } = await setup();
      const L3 = f.tasks.L3.id;
      await db.insert(schema.activityTable).values([
        {
          taskId: L3,
          userId: f.owner.id,
          type: "status_changed",
          eventData: { oldStatus: "to-do", newStatus: "qualifizierung" },
        },
        {
          taskId: L3,
          userId: f.owner.id,
          type: "status_changed",
          eventData: { oldStatus: "qualifizierung", newStatus: "in-kontakt" },
        },
        {
          taskId: L3,
          userId: f.owner.id,
          type: "status_changed",
          eventData: { oldStatus: "in-kontakt", newStatus: "terminiert" },
        },
        { taskId: L3, userId: f.owner.id, type: "comment", content: "Anruf" },
      ]);
      const typesOf = async (app: App, path: string) => {
        const response = await app.request(path);
        expect(response.status, path).toBe(200);
        return (
          (await response.json()) as Array<{
            type: string;
            taskId: string;
            eventData: { newStatus?: string } | null;
          }>
        )
          .filter((a) => a.taskId === L3)
          .map((a) => `${a.type}:${a.eventData?.newStatus ?? ""}`)
          .sort();
      };

      const leader = asUser(f.users.fkBD);
      expect(await typesOf(leader, `/api/activity/${L3}`)).toEqual([
        "comment:",
        "status_changed:terminiert",
      ]);
      expect(
        await typesOf(leader, `/api/activity/workspace/${f.workspace.id}`),
      ).toEqual(["comment:", "status_changed:terminiert"]);
      expect(
        await typesOf(asUser(f.owner), `/api/activity/${L3}`),
      ).toHaveLength(4);
    });

    it("finds no moves through columns before the card's entry column in the activity search", async () => {
      const { f } = await setup();
      await db.insert(schema.activityTable).values({
        taskId: f.tasks.L3.id,
        userId: f.owner.id,
        type: "status_changed",
        eventData: { oldStatus: "qualifizierung", newStatus: "in-kontakt" },
      });
      const search = async (user: User) =>
        (
          (await (
            await asUser(user).request(
              `/api/search?q=kontakt&type=activities&workspaceId=${f.workspace.id}`,
            )
          ).json()) as { results: unknown[] }
        ).results;

      expect(await search(f.users.fkBD)).toEqual([]);
      expect(await search(f.owner)).toHaveLength(1);
    });
  });

  describe("moving a card before its entry column", () => {
    const REFUSED: Array<
      [string, (x: Fixture, app: App) => Promise<Response>]
    > = [
      [
        "updateTaskStatus",
        (x, app) =>
          send(app, "PUT", `/task/status/${x.f.tasks.L2.id}`, {
            status: "qualifizierung",
          }),
      ],
      [
        "updateTask",
        (x, app) =>
          send(app, "PUT", `/task/${x.f.tasks.L2.id}`, {
            title: "Lead",
            priority: "medium",
            status: "to-do",
            projectId: x.f.project.id,
            position: 1,
          }),
      ],
      [
        "reorderTasks",
        (x, app) =>
          send(app, "POST", "/task/reorder", {
            projectId: x.f.project.id,
            tasks: [
              { id: x.f.tasks.L2.id, position: 1, status: "qualifizierung" },
            ],
          }),
      ],
      [
        "bulk updateStatus",
        (x, app) =>
          send(app, "PATCH", "/task/bulk", {
            taskIds: [x.f.tasks.L4.id, x.f.tasks.L2.id],
            operation: "updateStatus",
            value: "to-do",
          }),
      ],
      [
        "moveTask before the card's entry column of another project",
        (x, app) =>
          send(app, "PUT", `/task/move/${x.f.tasks.L2.id}`, {
            destinationProjectId: x.other.project.id,
            destinationStatus: "qualifizierung",
          }),
      ],
    ];

    it.each(REFUSED)(
      "refuses %s with 403 and leaves the card where it is",
      async (_name, request) => {
        const x = await setup();

        const response = await request(x, asUser(x.f.users.fkBD));

        expect(response.status, await response.clone().text()).toBe(403);
        expect(await statusOf(x.f.tasks.L2.id)).toBe("in-kontakt");
        expect(await statusOf(x.f.tasks.L4.id)).toBe("qualifizierung");
      },
    );

    it("moves a card to and after its entry column, and a card without one anywhere", async () => {
      const x = await setup();
      const app = asUser(x.f.users.fkBD);

      const later = await send(app, "PUT", `/task/status/${x.f.tasks.L2.id}`, {
        status: "terminiert",
      });
      const back = await send(app, "PUT", `/task/status/${x.f.tasks.L2.id}`, {
        status: "in-kontakt",
      });
      const free = await send(app, "PUT", `/task/status/${x.f.tasks.L4.id}`, {
        status: "to-do",
      });

      expect(later.status, await later.clone().text()).toBe(200);
      expect(back.status, await back.clone().text()).toBe(200);
      expect(free.status, await free.clone().text()).toBe(200);
      expect(await statusOf(x.f.tasks.L2.id)).toBe("in-kontakt");
      expect(await statusOf(x.f.tasks.L4.id)).toBe("to-do");
    });

    it("lets the owner move a card before its entry column", async () => {
      const x = await setup();

      const response = await send(
        asUser(x.f.owner),
        "PUT",
        `/task/status/${x.f.tasks.L2.id}`,
        { status: "qualifizierung" },
      );

      expect(response.status).toBe(200);
      expect(await statusOf(x.f.tasks.L2.id)).toBe("qualifizierung");
    });
  });

  describe("pushes", () => {
    it("warns for a card entry column the card's project lacks", async () => {
      const { f } = await setup();
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

      await putTaskUnits(f, [
        {
          taskId: f.tasks.L1.id,
          unitId: "U3",
          entryColumn: "gibt-es-nicht",
        },
        {
          taskId: f.tasks.L2.id,
          unitId: "U3",
          entryColumn: "terminiert",
        },
      ]);
      await send(
        asUser(f.owner),
        "PUT",
        `/pegasus-visibility/task/${f.tasks.L3.id}/unit`,
        { unitId: "U4", entryColumn: "auch-nicht" },
      );

      const warned = warn.mock.calls.map((args) => args.join(" ")).join("\n");
      expect(warned).toContain(
        `"gibt-es-nicht" not found in project ${f.project.id}`,
      );
      expect(warned).toContain(
        `"auch-nicht" not found in project ${f.project.id}`,
      );
      expect(warned).not.toContain("terminiert");
      expect(warned).not.toContain(f.tasks.L1.title);
    });

    it("announces a changed entryFromCard to the member it concerns", async () => {
      const { f } = await setup();
      published.length = 0;

      await pushFkBD(f, { ...FOLLOWS_CARD, entryFromCard: false });

      expect(
        published.filter((event) => event.type === "pegasus_scope.updated"),
      ).toEqual([
        {
          type: "pegasus_scope.updated",
          data: { workspaceId: f.workspace.id, userIds: [f.users.fkBD.id] },
        },
      ]);
    });
  });
});
