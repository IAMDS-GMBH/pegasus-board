// Pegasus fork (PEGA-172, PEGA-61): the emails whose scope a new snapshot
// changes (added, dropped, or a different mode, unit set, right set, entry
// column or following of the card's entry column). Order and duplicates do
// not count; a missing entry column is null, a missing entryFromCard false.

export type StoredScope = {
  email: string;
  mode: string;
  unitIds: readonly string[];
  permissions: readonly string[];
  entryColumn?: string | null;
  entryFromCard?: boolean;
};

function fingerprint(scope: StoredScope): string {
  return JSON.stringify([
    scope.mode,
    [...new Set(scope.unitIds)].sort(),
    [...new Set(scope.permissions)].sort(),
    scope.entryColumn ?? null,
    scope.entryFromCard ?? false,
  ]);
}

export function changedScopeEmails(
  before: readonly StoredScope[],
  after: readonly StoredScope[],
): string[] {
  const old = new Map(before.map((s) => [s.email, fingerprint(s)]));
  const next = new Map(after.map((s) => [s.email, fingerprint(s)]));
  return [...new Set([...old.keys(), ...next.keys()])]
    .filter((email) => old.get(email) !== next.get(email))
    .sort();
}
