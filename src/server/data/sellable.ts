import { getTableName, sql } from "drizzle-orm";
import { batches, stockQuarantine } from "../../../db/schema";

// The one definition of sellable stock. Every reader uses this.
function sellableQuantitySql() {
  const batchColumn = (column: { name: string }) =>
    sql.raw(`"${getTableName(batches)}"."${column.name}"`);
  const quarantineColumn = (column: { name: string }) =>
    sql.raw(`"${getTableName(stockQuarantine)}"."${column.name}"`);

  return sql<number>`${batchColumn(batches.quantityOnHand)} - coalesce((select sum(${quarantineColumn(stockQuarantine.quantity)}) from ${stockQuarantine} where ${quarantineColumn(stockQuarantine.batchId)} = ${batchColumn(batches.id)} and ${quarantineColumn(stockQuarantine.branchId)} = ${batchColumn(batches.branchId)} and ${quarantineColumn(stockQuarantine.status)} = 'held'), 0)`;
}

export { sellableQuantitySql };
