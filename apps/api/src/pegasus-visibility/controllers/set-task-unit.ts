import { eq } from "drizzle-orm";
import db, { schema } from "../../database";
import { warnUnknownTaskEntryColumns } from "../warn-unknown-entry-columns";

// A null unit removes the row, and with it the card's entry column (PEGA-61).
async function setTaskUnit(
  taskId: string,
  unitId: string | null,
  entryColumn: string | null,
) {
  if (unitId === null) {
    await db
      .delete(schema.pegasusTaskUnitTable)
      .where(eq(schema.pegasusTaskUnitTable.taskId, taskId));
    return { taskId, unitId, entryColumn: null };
  }
  await db
    .insert(schema.pegasusTaskUnitTable)
    .values({ taskId, unitId, entryColumn })
    .onConflictDoUpdate({
      target: schema.pegasusTaskUnitTable.taskId,
      set: { unitId, entryColumn },
    });
  await warnUnknownTaskEntryColumns([{ taskId, entryColumn }]);
  return { taskId, unitId, entryColumn };
}

export default setTaskUnit;
