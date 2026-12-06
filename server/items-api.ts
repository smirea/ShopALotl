import type { Row, ServerMigration, ServerWriter, Space, SqlDriver, Values } from "sync-engine/core";
import { z } from "zod";
import { nameKey } from "./name-key";
import { itemSource, MAIN_LIST_ID, MAX_BOUGHT, MAX_SOURCES, type ItemSource } from "./schema";

/**
 * How the owner's other apps read and change lists without a sync client of their own: A Better Me adds a recipe's
 * ingredients. They reach the server with the owner token the app shares in the team keychain group
 * (`shopalotl-link`), and the rows they write sync to every device like any other. `docs/api.md` is the reference.
 *
 * Each write is the same edit the app makes for the same gesture (`Edits` in the app), so a check from another app
 * records a purchase and a rename keeps the item's history, exactly as on the phone.
 */
export const SPACE_ROUTES = new Set([
  "GET /api/lists",
  "GET /api/items",
  "POST /api/add-items",
  "POST /api/update-items",
  "POST /api/remove-items",
]);
/** Whether a request the host received with `/api` stripped is one of `SPACE_ROUTES`. */
export const isSpaceRoute = (request: Request) =>
  SPACE_ROUTES.has(`${request.method} /api${new URL(request.url).pathname}`);

/** The first list's name while it has no row (`ShoppingList.main` in the app). */
const MAIN_LIST_NAME = "Groceries";
/** An uncheck this soon after the check was a slip, so the purchase is taken back (`Edits.slipWindow`). */
const SLIP_WINDOW_MS = 6 * 3600 * 1000;

const name = z.string().trim().min(1).max(200);
const quantity = z.string().trim().max(40);
const listRef = z.object({ id: z.string().min(1) });

const AddItemsRequest = z.object({
  /** An existing list by id, or a new list by name. */
  list: z.union([listRef, z.object({ name })]),
  source: itemSource,
  items: z
    .array(z.object({ name, quantity: quantity.default("") }))
    .min(1)
    .max(200),
});
export type AddItemsRequest = z.input<typeof AddItemsRequest>;

const UpdateItemsRequest = z.object({
  list: listRef,
  /** Each item by its current name, matched as the app matches names (`NameKey`), with the fields to change. */
  items: z
    .array(
      z.object({
        name,
        checked: z.boolean().optional(),
        quantity: quantity.optional(),
        note: z.string().trim().max(500).optional(),
        rename: name.optional(),
      }),
    )
    .min(1)
    .max(200),
});
export type UpdateItemsRequest = z.input<typeof UpdateItemsRequest>;

const RemoveItemsRequest = z.object({
  list: listRef,
  /** With a source, a remove takes back only that source's add (see `removeItems`). */
  source: itemSource.optional(),
  items: z
    .array(z.object({ name }))
    .min(1)
    .max(200),
});
export type RemoveItemsRequest = z.input<typeof RemoveItemsRequest>;

export type ListSummary = { id: string; name: string; needed: number };
type ListRef = { id: string; name: string };
export type ApiItem = {
  name: string;
  state: "needed" | "checked";
  quantity: string;
  note: string;
  addedAt: string;
  sources: ItemSource[];
};
export type AddItemsResponse = {
  list: ListRef;
  /** Items that went onto the list: new ones, and remembered ones that were off it or checked. */
  added: number;
  /** Items that were already on the list and still needed, which kept their amount. */
  alreadyNeeded: number;
};
export type UpdateItemsResponse = {
  list: ListRef;
  /** Every item asked about that is on the list, as it reads after the change, in the order asked. */
  items: ApiItem[];
  /** Names asked about that are not on the list. */
  missing: string[];
};
export type RemoveItemsResponse = {
  list: ListRef;
  removed: number;
  /** Items left on the list because the source did not put them there, or another source still wants them. */
  kept: number;
  missing: string[];
};

type ItemRow = {
  id: string;
  name: string;
  state: string;
  quantity: string;
  note: string;
  added_at: string;
  bought: string[];
  sources: ItemSource[];
};

class Refusal extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const instant = (date: Date) => date.toISOString();
const json = (status: number, body: unknown) => Response.json(body, { status });
const sameSource = (a: ItemSource, b: ItemSource) => a.app === b.app && a.id === b.id;

/** Every list in switcher order, with the first list even before it has a row. */
export function readLists(driver: SqlDriver): ListSummary[] {
  const counts = new Map(
    driver
      .exec("SELECT list_id, COUNT(*) AS needed FROM items WHERE state = 'needed' GROUP BY list_id")
      .map((row) => [String(row.list_id), Number(row.needed)]),
  );
  const rows = driver
    .exec("SELECT id, name FROM lists ORDER BY position, created_at, id")
    .map((row) => ({ id: String(row.id), name: String(row.name) }));
  const lists = rows.some((list) => list.id === MAIN_LIST_ID)
    ? rows
    : [{ id: MAIN_LIST_ID, name: MAIN_LIST_NAME }, ...rows];
  return lists.map((list) => ({ ...list, needed: counts.get(list.id) ?? 0 }));
}

export const SHOPALOTL_SERVER_MIGRATION: ServerMigration = {
  descriptor: "shopalotl-server-v1",
  apply(driver) {
    driver.exec(
      "CREATE INDEX IF NOT EXISTS idx_items_list_active ON items (list_id, added_at, name) WHERE state != 'off'",
    );
    driver.exec(
      "CREATE INDEX IF NOT EXISTS idx_items_needed_list ON items (list_id) WHERE state = 'needed'",
    );
  },
};

function findList(driver: SqlDriver, id: string): ListRef {
  const row = driver.exec("SELECT id, name FROM lists WHERE id = ?", [id])[0];
  if (row) return { id: String(row.id), name: String(row.name) };
  if (id === MAIN_LIST_ID) return { id: MAIN_LIST_ID, name: MAIN_LIST_NAME };
  throw new Refusal(404, "No such list");
}

function parseArray<T>(value: unknown, item: z.ZodType<T>): T[] {
  try {
    const parsed = z.array(item).safeParse(JSON.parse(String(value ?? "[]")));
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}

function decodeItemRow(row: Row): ItemRow {
  return {
    id: String(row.id),
    name: String(row.name),
    state: String(row.state),
    quantity: String(row.quantity),
    note: String(row.note),
    added_at: String(row.added_at),
    bought: parseArray(row.bought, z.string()),
    sources: parseArray(row.sources, itemSource),
  };
}

function readItem(driver: SqlDriver, id: string): ItemRow | null {
  const row = driver.exec("SELECT * FROM items WHERE id = ?", [id])[0];
  return row ? decodeItemRow(row) : null;
}

const toApiItem = (row: ItemRow): ApiItem => ({
  name: row.name,
  state: row.state === "checked" ? "checked" : "needed",
  quantity: row.quantity,
  note: row.note,
  addedAt: row.added_at,
  sources: row.sources,
});

/** What is on a list, needed and checked, in the order it was added: the order of a plain list in the app. */
export function readItems(driver: SqlDriver, listId: string): { list: ListRef; items: ApiItem[] } {
  const list = findList(driver, listId);
  const rows = driver.exec(
    "SELECT id, name, state, quantity, note, added_at, bought, sources FROM items WHERE list_id = ? AND state != 'off' ORDER BY added_at, name",
    [listId],
  );
  return { list, items: rows.map((row) => toApiItem(decodeItemRow(row))) };
}

/**
 * Puts each named item on the list once. Names that share a key are one item, the first name and the first amount
 * winning, so "Onion" from two lines of a recipe is one row. An item already needed keeps its amount, since the owner
 * may have typed one; the source is added to its list. A remembered item comes back as `Edits.added` brings it back:
 * needed, added now, with this amount when one is given.
 */
export function addItems(
  server: ServerWriter,
  driver: SqlDriver,
  input: z.output<typeof AddItemsRequest>,
  now: Date,
): AddItemsResponse {
  let list: ListRef;
  if ("id" in input.list) {
    list = findList(driver, input.list.id);
  } else {
    const last = Number(driver.exec("SELECT MAX(position) AS last FROM lists")[0]?.last ?? 0);
    list = { id: crypto.randomUUID().toLowerCase(), name: input.list.name };
    server.put("lists", list.id, {
      name: list.name,
      grouping: "category",
      category_order: "[]",
      position: last + 1,
      created_at: instant(now),
    });
  }

  const wanted = new Map<string, { name: string; quantity: string }>();
  for (const item of input.items) {
    const key = nameKey(item.name);
    if (!key) continue;
    const seen = wanted.get(key);
    if (!seen) wanted.set(key, { ...item });
    else if (!seen.quantity) seen.quantity = item.quantity;
  }

  let added = 0;
  let alreadyNeeded = 0;
  for (const [key, item] of wanted) {
    const id = `${list.id}/${key}`;
    const existing = readItem(driver, id);
    if (!existing) {
      added++;
      server.put("items", id, {
        list_id: list.id,
        name: item.name,
        state: "needed",
        quantity: item.quantity,
        note: "",
        added_at: instant(now),
        bought: "[]",
        sources: JSON.stringify([input.source]),
      });
      continue;
    }
    const patch: Values = {};
    if (existing.state === "needed") {
      alreadyNeeded++;
      if (!existing.sources.some((source) => sameSource(source, input.source)))
        patch.sources = JSON.stringify([...existing.sources, input.source].slice(-MAX_SOURCES));
      if (!existing.quantity && item.quantity) patch.quantity = item.quantity;
    } else {
      added++;
      patch.state = "needed";
      patch.added_at = instant(now);
      patch.sources = JSON.stringify([input.source]);
      if (item.quantity) patch.quantity = item.quantity;
    }
    if (Object.keys(patch).length) server.patch("items", id, patch);
  }
  return { list, added, alreadyNeeded };
}

/** The on-list row a name stands for on a list, or null when the name has no key or the item is not on the list. */
function onList(driver: SqlDriver, listId: string, itemName: string): ItemRow | null {
  const key = nameKey(itemName);
  const row = key ? readItem(driver, `${listId}/${key}`) : null;
  return row && row.state !== "off" ? row : null;
}

/** Only the columns that differ, so a change syncs as the smallest patch and two devices' edits to other fields merge. */
function patchOf(before: ItemRow, after: ItemRow): Values {
  const patch: Values = {};
  if (after.name !== before.name) patch.name = after.name;
  if (after.state !== before.state) patch.state = after.state;
  if (after.quantity !== before.quantity) patch.quantity = after.quantity;
  if (after.note !== before.note) patch.note = after.note;
  if (after.bought.join() !== before.bought.join()) patch.bought = JSON.stringify(after.bought);
  return patch;
}

/**
 * Checks, unchecks, renames, and changes the amount or note of items on a list. A check records a purchase and an
 * uncheck within `SLIP_WINDOW_MS` of it takes the purchase back (`Edits.toggled`). A rename to a name with another key
 * moves the item to that key's row with the purchases of both (`Edits.edited`).
 */
export function updateItems(
  server: ServerWriter,
  driver: SqlDriver,
  input: z.output<typeof UpdateItemsRequest>,
  now: Date,
): UpdateItemsResponse {
  const list = findList(driver, input.list.id);
  for (const item of input.items)
    if (item.rename !== undefined && !nameKey(item.rename))
      throw new Refusal(400, `"${item.rename}" has no letter or digit to name an item by`);

  const items: ApiItem[] = [];
  const missing: string[] = [];
  for (const change of input.items) {
    const before = onList(driver, list.id, change.name);
    if (!before) {
      missing.push(change.name);
      continue;
    }
    const after: ItemRow = { ...before, bought: [...before.bought] };
    if (change.checked === true && before.state === "needed") {
      after.state = "checked";
      after.bought = [...after.bought, instant(now)].slice(-MAX_BOUGHT);
    } else if (change.checked === false && before.state === "checked") {
      after.state = "needed";
      const last = after.bought.at(-1);
      if (last && now.getTime() - Date.parse(last) < SLIP_WINDOW_MS) after.bought.pop();
    }
    if (change.quantity !== undefined) after.quantity = change.quantity;
    if (change.note !== undefined) after.note = change.note;
    if (change.rename !== undefined) after.name = change.rename;

    const key = nameKey(after.name)!;
    const id = `${list.id}/${key}`;
    if (id === before.id) {
      const patch = patchOf(before, after);
      if (Object.keys(patch).length) server.patch("items", id, patch);
    } else {
      const atNewKey = readItem(driver, id);
      const bought = [...new Set([...after.bought, ...(atNewKey?.bought ?? [])])].sort().slice(-MAX_BOUGHT);
      server.delete("items", before.id);
      server.put("items", id, {
        list_id: list.id,
        name: after.name,
        state: after.state,
        quantity: after.quantity,
        note: after.note,
        added_at: after.added_at,
        bought: JSON.stringify(bought),
        sources: JSON.stringify(after.sources),
      });
    }
    items.push(toApiItem(readItem(driver, id)!));
  }
  return { list, items, missing };
}

/**
 * Takes items off a list as a swipe does (`Edits.removed`): one bought before is remembered for suggestions, one never
 * bought leaves nothing behind. With a source, only that source's add is taken back: an item it did not put on the
 * list stays, and one another source also wants stays with the other sources, so removing a recipe's ingredients
 * keeps the onions another recipe needs.
 */
export function removeItems(
  server: ServerWriter,
  driver: SqlDriver,
  input: z.output<typeof RemoveItemsRequest>,
): RemoveItemsResponse {
  const list = findList(driver, input.list.id);
  let removed = 0;
  let kept = 0;
  const missing: string[] = [];
  const done = new Set<string>();
  for (const { name: itemName } of input.items) {
    const item = onList(driver, list.id, itemName);
    if (!item) {
      if (!done.has(nameKey(itemName) ?? itemName)) missing.push(itemName);
      continue;
    }
    done.add(nameKey(itemName)!);
    if (input.source) {
      const source = input.source;
      const others = item.sources.filter((other) => !sameSource(other, source));
      if (others.length === item.sources.length || others.length > 0) {
        kept++;
        if (others.length < item.sources.length) server.patch("items", item.id, { sources: JSON.stringify(others) });
        continue;
      }
    }
    removed++;
    if (item.bought.length === 0) server.delete("items", item.id);
    else server.patch("items", item.id, { state: "off" });
  }
  return { list, removed, kept, missing };
}

function parsed<T>(schema: z.ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success) throw new Refusal(400, result.error.issues[0]?.message ?? "Invalid body");
  return result.data;
}

/** Answers `SPACE_ROUTES` after the owner check, with the `/api` prefix stripped. The host nudges live clients when the head moved. */
export async function handleSpaceRoute(
  request: Request,
  space: Space,
  driver: SqlDriver,
  now = new Date(),
): Promise<Response> {
  const url = new URL(request.url);
  const route = `${request.method} ${url.pathname}`;
  try {
    if (route === "GET /lists") return json(200, { lists: readLists(driver) });
    if (route === "GET /items") {
      const list = url.searchParams.get("list");
      if (!list) throw new Refusal(400, "Name the list: ?list=<id>");
      return json(200, readItems(driver, list));
    }
    const body: unknown = await request.json().catch(() => null);
    if (route === "POST /add-items") {
      const input = parsed(AddItemsRequest, body);
      return json(200, space.change((server) => addItems(server, driver, input, now)));
    }
    if (route === "POST /update-items") {
      const input = parsed(UpdateItemsRequest, body);
      return json(200, space.change((server) => updateItems(server, driver, input, now)));
    }
    if (route === "POST /remove-items") {
      const input = parsed(RemoveItemsRequest, body);
      return json(200, space.change((server) => removeItems(server, driver, input)));
    }
    return json(404, { ok: false, error: "Not found" });
  } catch (error) {
    if (error instanceof Refusal) return json(error.status, { ok: false, error: error.message });
    throw error;
  }
}
