/**
 * Runs production ShopALotl space migrations (fresh + upgraded) and asserts `EXPLAIN QUERY PLAN` uses selective
 * indexes without table scans or temp sorts on hot server queries.
 */
import { bunSqlite } from "sync-engine/bun-sqlite";
import { createSpace, type SqlDriver, type SqlValue } from "sync-engine/core";
import { SHOPALOTL_SERVER_MIGRATION } from "../server/items-api";
import { schema } from "../server/schema";

type QueryCheck = {
  name: string;
  sql: string;
  params?: SqlValue[];
  mustInclude: RegExp[];
  forbid?: RegExp[];
};

const FORBID_DEFAULT = [/\bSCAN\b/i, /\bUSE TEMP B-TREE\b/i];

function checkPlans(driver: SqlDriver, label: string, checks: QueryCheck[]) {
  const failures: string[] = [];
  for (const check of checks) {
    const plan = driver
      .exec(`EXPLAIN QUERY PLAN ${check.sql}`, check.params ?? [])
      .map((row) => String(row.detail))
      .join(" | ");
    for (const pattern of check.forbid ?? FORBID_DEFAULT) {
      if (pattern.test(plan)) {
        failures.push(`[${label}] ${check.name}: forbidden ${pattern} in plan "${plan}"\n  SQL: ${check.sql}`);
      }
    }
    for (const pattern of check.mustInclude) {
      if (!pattern.test(plan)) {
        failures.push(`[${label}] ${check.name}: missing ${pattern} in plan "${plan}"\n  SQL: ${check.sql}`);
      }
    }
  }
  if (failures.length) throw new Error(`db:check failed:\n${failures.join("\n")}`);
}

/** A table the engine created before it keyed new tables without a rowid finds its key through the automatic index. */
const byKey = (table: string) => new RegExp(`SEARCH ${table} USING (?:INDEX sqlite_autoindex_${table}_1|PRIMARY KEY)`, "i");

const HOT_QUERIES: QueryCheck[] = [
  {
    name: "findList PK lookup",
    sql: "SELECT id, name FROM lists WHERE id = ?",
    params: ["main"],
    mustInclude: [byKey("lists")],
  },
  {
    name: "readItems active list ordered without temp sort",
    sql: "SELECT id, name, state, quantity, note, added_at, bought, sources FROM items WHERE list_id = ? AND state != 'off' ORDER BY added_at, name",
    params: ["main"],
    mustInclude: [/SEARCH items USING INDEX idx_items_list_active/i],
  },
  {
    name: "readLists needed counts per list via partial covering index",
    sql: "SELECT list_id, COUNT(*) AS needed FROM items WHERE state = 'needed' GROUP BY list_id",
    mustInclude: [/SCAN items USING COVERING INDEX idx_items_needed_list/i],
    forbid: [/\bUSE TEMP B-TREE\b/i],
  },
  {
    name: "readItem PK lookup",
    sql: "SELECT * FROM items WHERE id = ?",
    params: ["main/milk"],
    mustInclude: [byKey("items")],
  },
];

// Fresh migration
{
  const driver = bunSqlite(":memory:");
  const space = createSpace(driver, schema, { serverMigration: SHOPALOTL_SERVER_MIGRATION });
  space.migrate();
  space.migrate();
  checkPlans(driver, "fresh", HOT_QUERIES);
}

// Upgraded migration from pre-index database
{
  const driver = bunSqlite(":memory:");
  createSpace(driver, schema).migrate();
  const upgraded = createSpace(driver, schema, { serverMigration: SHOPALOTL_SERVER_MIGRATION });
  upgraded.migrate();
  checkPlans(driver, "upgraded", HOT_QUERIES);
}

console.log(`db:check passed (${HOT_QUERIES.length} hot queries verified on fresh and upgraded databases)`);
