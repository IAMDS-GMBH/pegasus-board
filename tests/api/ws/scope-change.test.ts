import type { WSContext } from "hono/ws";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vite-plus/test";
import { subscribeToEvent } from "../../../apps/api/src/events";
import {
  addConnection,
  addUserConnection,
  initializeWebSocketAdapter,
  removeConnection,
  removeUserConnection,
  shutdownWebSocketAdapter,
} from "../../../apps/api/src/ws";

// Pegasus fork (PEGA-172, 18804): when a Hub snapshot changes what members
// see, their lists and every open board of the workspace refetch through the
// scoped endpoints, without reload or new login.

const m = vi.hoisted(() => ({
  redis: false,
  publish: vi.fn(),
}));
vi.mock("../../../apps/api/src/database", () => ({
  default: {
    select: (fields: Record<string, unknown>) => ({
      from: () => ({
        where: () =>
          fields.role && fields.userId
            ? Promise.resolve([
                { userId: "user", role: "member" },
                { userId: "viewer", role: "member" },
              ])
            : fields.role
              ? Promise.resolve([])
              : fields.userId
                ? Promise.resolve([{ userId: "user" }, { userId: "viewer" }])
                : { limit: async () => [{ workspaceId: "ws" }] },
      }),
    }),
  },
}));
vi.mock(
  "../../../apps/api/src/project-access/filter-users-with-project-access",
  () => ({
    filterUsersWithProjectAccess: async () => new Set(["user", "viewer"]),
  }),
);
vi.mock("../../../apps/api/src/ws/project-read-access", () => ({
  getProjectReadAccess: async () => ({
    readers: new Set(["user", "viewer"]),
    apiKeys: new Map(),
  }),
}));
vi.mock("../../../apps/api/src/events", () => ({ subscribeToEvent: vi.fn() }));
vi.mock(
  "../../../apps/api/src/project-access/list-workspace-project-ids",
  () => ({ listWorkspaceProjectIds: async () => ["board", "other-board"] }),
);
vi.mock("../../../apps/api/src/redis", () => ({
  isRedisConfigured: () => m.redis,
  getRedisPub: () => ({ publish: m.publish }),
  getRedisSub: () => ({
    on: vi.fn(),
    off: vi.fn(),
    psubscribe: vi.fn(async () => {}),
    punsubscribe: vi.fn(),
  }),
  closeRedis: vi.fn(),
}));

const scopeUpdated = vi
  .mocked(subscribeToEvent)
  .mock.calls.find(([eventName]) => eventName === "pegasus_scope.updated")?.[1];

const cleanup: Array<() => void> = [];
function socket() {
  return { send: vi.fn(), close: vi.fn() };
}
const sent = (ws: ReturnType<typeof socket>) =>
  ws.send.mock.calls.map(([data]) => JSON.parse(data as string));

beforeEach(() => {
  m.redis = false;
  m.publish.mockResolvedValue(1);
});
afterEach(async () => {
  await shutdownWebSocketAdapter();
  for (const undo of cleanup.splice(0)) undo();
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe("pegasus scope change delivery", () => {
  it("refetches the member's lists and every open board of the workspace", async () => {
    vi.useFakeTimers();
    await initializeWebSocketAdapter();
    const tab = socket();
    const userConn = addUserConnection("user", tab as unknown as WSContext);
    cleanup.push(() => removeUserConnection("user", userConn));
    const boards = ["board", "other-board"].map((projectId) => {
      const ws = socket();
      const conn = addConnection(
        projectId,
        ws as unknown as WSContext,
        "viewer",
        "window",
        "ws",
      );
      cleanup.push(() => removeConnection(projectId, conn));
      return ws;
    });

    await scopeUpdated?.(
      { workspaceId: "ws", userIds: ["user"] },
      { eventId: "event" },
    );
    await vi.advanceTimersByTimeAsync(100);

    expect(sent(tab)).toEqual([
      { type: "PROJECT_ACCESS_CHANGED", workspaceId: "ws" },
    ]);
    expect(sent(boards[0])).toEqual([
      { type: "PROJECT_UPDATED", projectId: "board" },
    ]);
    expect(sent(boards[1])).toEqual([
      { type: "PROJECT_UPDATED", projectId: "other-board" },
    ]);
  });

  it("fans the member's refresh out to other instances through Redis", async () => {
    m.redis = true;
    await initializeWebSocketAdapter();

    await scopeUpdated?.(
      { workspaceId: "ws", userIds: ["user"] },
      { eventId: "event" },
    );

    const userMessages = m.publish.mock.calls
      .filter(([channel]) => channel === "kaneo:ws-user:user:broadcast")
      .map(([, body]) => JSON.parse(body as string));
    expect(userMessages).toEqual([
      expect.objectContaining({
        userId: "user",
        message: { type: "PROJECT_ACCESS_CHANGED", workspaceId: "ws" },
      }),
    ]);
  });
});
