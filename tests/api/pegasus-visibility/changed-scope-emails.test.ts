import { describe, expect, it } from "vite-plus/test";
import {
  changedScopeEmails,
  type StoredScope,
} from "../../../apps/api/src/pegasus-visibility/changed-scope-emails";

// Pegasus fork (PEGA-172): which members a new Hub snapshot concerns, so only
// a real change of what they see or may do reaches their open boards.

const fk: StoredScope = {
  email: "fk@wwk.test",
  mode: "units",
  unitIds: ["U3", "U4"],
  permissions: ["LEAD_EDIT", "LEAD_READ"],
  entryColumn: "beratung",
};
const other: StoredScope = {
  email: "other@wwk.test",
  mode: "all",
  unitIds: [],
  permissions: [],
  entryColumn: null,
};

describe("changedScopeEmails", () => {
  it("finds nothing when the snapshot is the same up to order and duplicates", () => {
    expect(
      changedScopeEmails(
        [fk, other],
        [
          other,
          {
            ...fk,
            unitIds: ["U4", "U3", "U3"],
            permissions: ["LEAD_READ", "LEAD_EDIT"],
          },
        ],
      ),
    ).toEqual([]);
  });

  it("treats a missing entry column like null", () => {
    expect(
      changedScopeEmails([other], [{ ...other, entryColumn: undefined }]),
    ).toEqual([]);
  });

  // PEGA-61: following the card's entry column changes what the member sees.
  it("treats a missing entryFromCard like false", () => {
    expect(
      changedScopeEmails(
        [{ ...other, entryFromCard: false }],
        [{ ...other, entryFromCard: undefined }],
      ),
    ).toEqual([]);
  });

  it.each([
    ["mode", { mode: "all" as const, unitIds: [] }],
    ["units", { unitIds: ["U3"] }],
    ["rights", { permissions: ["LEAD_READ"] }],
    ["entry column", { entryColumn: "abschluss" }],
    ["entry column to null", { entryColumn: null }],
    ["following of the card's entry column", { entryFromCard: true }],
  ])("finds a member whose %s changed", (_name, change) => {
    expect(
      changedScopeEmails([fk, other], [{ ...fk, ...change }, other]),
    ).toEqual(["fk@wwk.test"]);
  });

  it("finds members who were added or dropped", () => {
    expect(changedScopeEmails([fk], [other])).toEqual([
      "fk@wwk.test",
      "other@wwk.test",
    ]);
  });
});
