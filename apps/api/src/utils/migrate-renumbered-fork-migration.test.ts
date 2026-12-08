import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("../database", () => ({ default: {} }));

import { RENUMBERED_FORK_MIGRATION_TIMESTAMPS } from "./migrate-renumbered-fork-migration";

const journal = JSON.parse(
  readFileSync(
    new URL("../../drizzle/meta/_journal.json", import.meta.url),
    "utf8",
  ),
) as { entries: Array<{ when: number; tag: string }> };

describe("renumbered fork migrations", () => {
  // A forgotten timestamp that is still in the journal would be deleted and
  // rerun on every start.
  it("forgets no migration the journal still ships", () => {
    const shipped = new Set(journal.entries.map((entry) => entry.when));
    expect(
      RENUMBERED_FORK_MIGRATION_TIMESTAMPS.filter((when) => shipped.has(when)),
    ).toEqual([]);
  });
});
