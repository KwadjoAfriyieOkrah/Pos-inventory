import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { config } from "dotenv";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";

config({ path: resolve(process.cwd(), ".env.local"), quiet: true });

const restoreDatabaseName = "pos_restore_test";
const expectedMigrationCount = 27;

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let value = "";
  let quoted = false;

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];

    if (quoted) {
      if (character === '"') {
        if (text[index + 1] === '"') {
          value += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        value += character;
      }
    } else if (character === '"') {
      quoted = true;
    } else if (character === ",") {
      row.push(value);
      value = "";
    } else if (character === "\n") {
      row.push(value);
      rows.push(row);
      row = [];
      value = "";
    } else if (character !== "\r") {
      value += character;
    }
  }

  if (quoted) throw new Error("Unterminated quoted CSV value");
  if (value.length > 0 || row.length > 0) {
    row.push(value);
    rows.push(row);
  }
  return rows;
}

function quoteIdentifier(identifier: string): string {
  if (!/^[a-z][a-z0-9_]*$/.test(identifier)) {
    throw new Error("Invalid CSV table or column name");
  }
  return `"${identifier}"`;
}

function newestExportDirectory(): string {
  const exportRoot = resolve(process.cwd(), "exports", "pos_dev");
  const folder = readdirSync(exportRoot, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isDirectory() &&
        /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}$/.test(entry.name),
    )
    .map((entry) => entry.name)
    .sort((left, right) => right.localeCompare(left))[0];

  if (!folder) throw new Error("No export folder found");
  return join(exportRoot, folder);
}

async function restoreCsv(
  pool: Pool,
  exportDirectory: string,
  fileName: string,
): Promise<{ table: string; headers: string[]; rows: string[][] }> {
  if (!/^[a-z][a-z0-9_]*\.csv$/.test(fileName)) {
    throw new Error("Invalid restore-order entry");
  }

  const table = fileName.slice(0, -".csv".length);
  const parsed = parseCsv(
    readFileSync(join(exportDirectory, fileName), "utf8"),
  );
  const headers = parsed[0];
  if (!headers || headers.length === 0) {
    throw new Error("CSV header missing");
  }

  const rows = parsed.slice(1);
  const columns = headers.filter(
    (column) => !(table === "sales" && column === "business_date"),
  );
  const columnMetadata = await pool.query<{
    column_name: string;
    is_nullable: "YES" | "NO";
  }>(
    `select column_name, is_nullable
     from information_schema.columns
     where table_schema = 'public' and table_name = $1`,
    [table],
  );
  const nullableColumns = new Set(
    columnMetadata.rows
      .filter((column) => column.is_nullable === "YES")
      .map((column) => column.column_name),
  );
  const knownColumns = new Set(
    columnMetadata.rows.map((column) => column.column_name),
  );

  if (
    columns.length === 0 ||
    columns.some((column) => !knownColumns.has(column))
  ) {
    throw new Error("CSV columns do not match the restore schema");
  }

  const columnIndexes = columns.map((column) => headers.indexOf(column));
  const values = rows.map((csvRow) => {
    if (csvRow.length !== headers.length) {
      throw new Error("CSV row width does not match its header");
    }
    return columns.map((column, columnIndex) => {
      const value = csvRow[columnIndexes[columnIndex]];
      if (value === undefined) {
        throw new Error("CSV value missing");
      }
      return value === "" && nullableColumns.has(column) ? null : value;
    });
  });

  const batchSize = Math.max(1, Math.floor(60000 / columns.length));
  for (let offset = 0; offset < values.length; offset += batchSize) {
    const batch = values.slice(offset, offset + batchSize);
    const parameters = batch.flat();
    const placeholders = batch.map((_, rowIndex) => {
      const firstParameter = rowIndex * columns.length + 1;
      return `(${columns
        .map((__, columnIndex) => `$${firstParameter + columnIndex}`)
        .join(", ")})`;
    });
    await pool.query(
      `insert into "public".${quoteIdentifier(table)} (${columns
        .map(quoteIdentifier)
        .join(", ")})
       values ${placeholders.join(", ")}`,
      parameters,
    );
  }

  return { table, headers, rows };
}

function databaseUrlFromEnvironment(): {
  targetUrl: string;
  adminUrl: string;
} {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("Refusing restore proof: DATABASE_URL is required.");
  }

  let targetUrl: URL;
  try {
    targetUrl = new URL(connectionString);
  } catch {
    throw new Error(
      "Refusing restore proof: DATABASE_URL must be a valid PostgreSQL URL.",
    );
  }

  if (targetUrl.hostname !== "localhost") {
    throw new Error("Refusing restore proof: database host must be localhost.");
  }
  if (decodeURIComponent(targetUrl.pathname.replace(/^\/+/, "")) !== restoreDatabaseName) {
    throw new Error(
      `Refusing restore proof: database name must be ${restoreDatabaseName}.`,
    );
  }

  const adminUrl = new URL(targetUrl);
  adminUrl.pathname = "/postgres";
  return { targetUrl: targetUrl.toString(), adminUrl: adminUrl.toString() };
}

async function main(): Promise<void> {
  let urls: { targetUrl: string; adminUrl: string };
  try {
    urls = databaseUrlFromEnvironment();
  } catch (error) {
    console.log(error instanceof Error ? error.message : "Refusing restore proof.");
    process.exitCode = 1;
    return;
  }

  let adminPool: Pool | undefined;
  let targetPool: Pool | undefined;
  let migrationCount: number | null = null;
  let restoreExecutionPassed = true;
  let sourceRefundCount: number | null = null;
  let restoredRefundCount: number | null = null;
  let sourceHeldRefundRows: number | null = null;
  let heldRefundRows: number | null = null;
  let invalidHeldRefundLinks: number | null = null;
  let sourceAcknowledgementCount: number | null = null;
  let restoredAcknowledgementCount: number | null = null;
  let cleanupPassed = false;

  try {
    adminPool = new Pool({ connectionString: urls.adminUrl });
    await adminPool.query(
      `select pg_terminate_backend(pid)
       from pg_stat_activity
       where datname = $1 and pid <> pg_backend_pid()`,
      [restoreDatabaseName],
    );
    await adminPool.query(`drop database if exists ${restoreDatabaseName}`);
    await adminPool.query(`create database ${restoreDatabaseName}`);

    targetPool = new Pool({ connectionString: urls.targetUrl });
    await migrate(drizzle(targetPool), {
      migrationsFolder: resolve(process.cwd(), "db", "migrations"),
    });

    const ledger = await targetPool.query<{ count: string }>(
      "select count(*)::text as count from drizzle.__drizzle_migrations",
    );
    migrationCount = Number(ledger.rows[0]?.count);

    const exportDirectory = newestExportDirectory();
    const restoreOrder = readFileSync(
      join(exportDirectory, "restore-order.txt"),
      "utf8",
    )
      .trim()
      .split(/\r?\n/)
      .filter(Boolean);
    let sourceRefundRows: string[][] = [];
    let sourceRefundHeaders: string[] = [];

    for (const fileName of restoreOrder) {
      const restored = await restoreCsv(
        targetPool,
        exportDirectory,
        fileName,
      );
      if (restored.table === "sale_voids") {
        sourceRefundRows = restored.rows;
        sourceRefundHeaders = restored.headers;
      } else if (restored.table === "refund_acknowledgements") {
        sourceAcknowledgementCount = restored.rows.length;
      } else if (restored.table === "stock_quarantine") {
        const statusIndex = restored.headers.indexOf("status");
        const refundIdIndex = restored.headers.indexOf("refund_id");
        sourceHeldRefundRows = restored.rows.filter(
          (row) => row[statusIndex] === "held" && row[refundIdIndex] !== "",
        ).length;
      }
    }

    const kindIndex = sourceRefundHeaders.indexOf("kind");
    const confirmedIndex = sourceRefundHeaders.indexOf(
      "confirmed_at_counter",
    );
    sourceRefundCount = sourceRefundRows.filter(
      (row) =>
        row[kindIndex] === "refund" && row[confirmedIndex] === "true",
    ).length;

    const refunds = await targetPool.query<{ count: string }>(
      `select count(*)::text as count
       from sale_voids
       where kind = 'refund' and confirmed_at_counter is true`,
    );
    restoredRefundCount = Number(refunds.rows[0]?.count);

    const heldRows = await targetPool.query<{ count: string }>(
      `select count(*)::text as count
       from stock_quarantine
       where status = 'held' and refund_id is not null`,
    );
    heldRefundRows = Number(heldRows.rows[0]?.count);

    const invalidLinks = await targetPool.query<{ count: string }>(
      `select count(*)::text as count
       from stock_quarantine quarantine
       where quarantine.status = 'held'
         and quarantine.refund_id is not null
         and not exists (
           select 1
           from sale_voids refund
           where refund.id = quarantine.refund_id
             and refund.organization_id = quarantine.organization_id
             and refund.branch_id = quarantine.branch_id
             and refund.kind = 'refund'
         )`,
    );
    invalidHeldRefundLinks = Number(invalidLinks.rows[0]?.count);

    const acknowledgements = await targetPool.query<{ count: string }>(
      "select count(*)::text as count from refund_acknowledgements",
    );
    restoredAcknowledgementCount = Number(acknowledgements.rows[0]?.count);
  } catch {
    restoreExecutionPassed = false;
  } finally {
    if (targetPool) {
      await targetPool.end().catch(() => undefined);
    }
    if (adminPool) {
      try {
        await adminPool.query(
          `select pg_terminate_backend(pid)
           from pg_stat_activity
           where datname = $1 and pid <> pg_backend_pid()`,
          [restoreDatabaseName],
        );
        await adminPool.query(
          `drop database if exists ${restoreDatabaseName}`,
        );
        cleanupPassed = true;
      } catch {
        cleanupPassed = false;
      }
      await adminPool.end().catch(() => undefined);
    }
  }

  const refundCheckPassed =
    sourceRefundCount !== null &&
    sourceRefundCount > 0 &&
    sourceRefundCount === restoredRefundCount;
  const linkCheckPassed =
    sourceHeldRefundRows !== null &&
    heldRefundRows !== null &&
    invalidHeldRefundLinks !== null &&
    sourceHeldRefundRows === heldRefundRows &&
    invalidHeldRefundLinks === 0;
  const acknowledgementCheckPassed =
    sourceAcknowledgementCount !== null &&
    sourceAcknowledgementCount === restoredAcknowledgementCount;

  console.log(
    `migration_ledger=${migrationCount ?? "unavailable"} ${
      migrationCount === expectedMigrationCount ? "PASS" : "FAIL"
    }`,
  );
  console.log(
    `confirmed_refunds=source:${sourceRefundCount ?? "unavailable"} restored:${
      restoredRefundCount ?? "unavailable"
    } ${refundCheckPassed ? "PASS" : "FAIL"}`,
  );
  console.log(
    `held_refund_quarantine=source:${sourceHeldRefundRows ?? "unavailable"} restored:${
      heldRefundRows ?? "unavailable"
    } invalid_links:${invalidHeldRefundLinks ?? "unavailable"
    } ${linkCheckPassed ? "PASS" : "FAIL"}`,
  );
  console.log(
    `refund_acknowledgements=source:${
      sourceAcknowledgementCount ?? "unavailable"
    } restored:${restoredAcknowledgementCount ?? "unavailable"} ${
      acknowledgementCheckPassed ? "PASS" : "FAIL"
    }`,
  );
  console.log(`restore_execution=${restoreExecutionPassed ? "PASS" : "FAIL"}`);
  console.log(`database_cleanup=${cleanupPassed ? "PASS" : "FAIL"}`);

  process.exitCode =
    restoreExecutionPassed &&
    migrationCount === expectedMigrationCount &&
    refundCheckPassed &&
    linkCheckPassed &&
    acknowledgementCheckPassed &&
    cleanupPassed
      ? 0
      : 1;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  void main();
}
