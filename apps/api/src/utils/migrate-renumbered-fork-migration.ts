import { sql } from "drizzle-orm";
import db from "../database";

// Drizzle only runs migrations newer than the latest applied row in
// drizzle.__drizzle_migrations. When an upstream sync brings migrations with
// timestamps older than fork migrations a database already ran, those rows
// must be forgotten or the upstream migrations are skipped. The fork
// migrations then run again under their new numbers, so they stay idempotent.
//
// - 0055 (workspace_role.assigned_only): renumbered on the 2026-10 sync.
// - 0064-0073: renumbered to 0074-0083 on the 2026-12 sync (upstream v2.50.0
//   brought its own 0064-0073). Their new timestamps sit just above upstream's
//   0073, so later upstream migrations run without another forget step.
//
// Rows are matched by timestamp alone: these values are unique to the fork,
// and a hash would miss a database that ran an earlier text of the same file.
export const RENUMBERED_FORK_MIGRATION_TIMESTAMPS = [
  1791186039997, // 0055_workspace_role_assigned_only
  1792412013481, // 0064_workspace_role_assigned_only
  1792503936310, // 0065_custom_field_show_on_card
  1793627789456, // 0066_pegasus_visibility
  1793884878700, // 0067_pegasus_permissions
  1794818453769, // 0068_api_key_rate_limit_1000
  1795528959873, // 0069_column_phase_lock
  1795701963544, // 0070_column_restricted
  1796135659697, // 0071_pegasus_entry_column
  1796286792768, // 0072_pegasus_card_entry_column
  1796646860020, // 0073_custom_field_hub_properties
];

export async function forgetRenumberedForkMigration() {
  const table = await db.execute(
    sql`SELECT to_regclass('drizzle.__drizzle_migrations') IS NOT NULL AS exists`,
  );
  const exists =
    table.rows[0]?.exists === true || table.rows[0]?.exists === "t";
  if (!exists) {
    return;
  }

  const result = await db.execute(sql`
    DELETE FROM drizzle.__drizzle_migrations
    WHERE created_at IN (${sql.join(
      RENUMBERED_FORK_MIGRATION_TIMESTAMPS.map((value) => sql`${value}`),
      sql`, `,
    )})
  `);

  if (result.rowCount) {
    console.log(
      `📝 Forgot ${result.rowCount} renumbered fork migration(s) so upstream migrations can run`,
    );
  }
}
