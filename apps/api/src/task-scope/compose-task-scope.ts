import type { HubScope, TaskScope } from "./task-scope";

// In a workspace the Hub manages, its scope applies to every governed member
// and the board's "assigned only" narrows it further; a member the Hub did
// not send (`hub: null`) sees nothing. Restricted columns (PEGA-170) stay
// hidden there unless the Hub granted LEAD_READ_INTAKE (`readsIntake`), and
// so are the columns before the member's entry column (PEGA-172). Without
// one, a member may follow each card's entry column instead (PEGA-61); her own
// entry column wins.
// Elsewhere only "assigned only" applies.
export function composeTaskScope(input: {
  userId: string;
  assignedOnly: boolean;
  managed: boolean;
  hub: HubScope | null;
  readsIntake: boolean;
}): TaskScope | null {
  const { userId, managed, hub } = input;
  const hidesRestrictedColumns = managed && !input.readsIntake;
  const entryColumnSlug = managed ? (hub?.entryColumn ?? null) : null;
  const entryFromCard =
    managed && entryColumnSlug === null && hub?.entryFromCard === true;
  const assignedOnly =
    input.assignedOnly || (managed && hub?.mode === "assigned");
  const unitIds = !managed
    ? null
    : !hub
      ? []
      : hub.mode === "units"
        ? hub.unitIds
        : null;

  if (
    !assignedOnly &&
    unitIds === null &&
    !hidesRestrictedColumns &&
    entryColumnSlug === null &&
    !entryFromCard
  ) {
    return null;
  }
  return {
    userId,
    assignedOnly,
    unitIds,
    hidesRestrictedColumns,
    entryColumnSlug,
    entryFromCard,
  };
}
