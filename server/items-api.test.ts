import { expect, test } from "bun:test";
import { bunSqlite } from "sync-engine/bun-sqlite";
import { createSpace } from "sync-engine/core";
import {
  handleSpaceRoute,
  readItems,
  SHOPALOTL_SERVER_MIGRATION,
  type AddItemsRequest,
  type RemoveItemsRequest,
  type UpdateItemsRequest,
} from "./items-api";
import { schema } from "./schema";

const now = new Date("2026-11-27T12:00:00.000Z");
const curry = { app: "a-better-me", id: "r1", title: "Curry" };
const dal = { app: "a-better-me", id: "r2", title: "Dal" };

function setup() {
  const driver = bunSqlite(":memory:");
  const space = createSpace(driver, schema, { serverMigration: SHOPALOTL_SERVER_MIGRATION });
  space.migrate();
  const post = async (route: string, body: unknown, at = now) => {
    const request = new Request(`http://space/${route}`, { method: "POST", body: JSON.stringify(body) });
    const response = await handleSpaceRoute(request, space, driver, at);
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  };
  const add = (body: AddItemsRequest) => post("add-items", body);
  const update = (body: UpdateItemsRequest, at = now) => post("update-items", body, at);
  const remove = (body: RemoveItemsRequest) => post("remove-items", body);
  const item = (id: string) => {
    const row = driver.exec("SELECT name, state, quantity, bought, sources FROM items WHERE id = ?", [id])[0];
    return row && { ...row, bought: JSON.parse(String(row.bought)), sources: JSON.parse(String(row.sources)) };
  };
  return { driver, space, add, update, remove, item };
}

test("names that share a key are one item, and an item already needed keeps its amount and gains the source", async () => {
  const { add, item, space } = setup();
  space.change((server) =>
    server.put("items", "main/onion", {
      list_id: "main",
      name: "Onion",
      state: "needed",
      quantity: "3",
      added_at: now.toISOString(),
    }),
  );
  const first = await add({
    list: { id: "main" },
    source: curry,
    items: [{ name: "Crème fraîche", quantity: "200 g" }, { name: "creme-fraiche" }, { name: "onion", quantity: "1" }],
  });
  expect(first.body).toMatchObject({ added: 1, alreadyNeeded: 1 });
  expect(item("main/creme fraiche")).toMatchObject({ state: "needed", quantity: "200 g", sources: [curry] });
  expect(item("main/onion")).toMatchObject({ quantity: "3", sources: [curry] });

  await add({ list: { id: "main" }, source: dal, items: [{ name: "Onion" }] });
  await add({ list: { id: "main" }, source: curry, items: [{ name: "Onion" }] });
  expect(item("main/onion")?.sources).toEqual([curry, dal]);
});

test("a remembered item comes back needed with only the source that brought it back", async () => {
  const { add, item, space } = setup();
  space.change((server) =>
    server.put("items", "main/milk", {
      list_id: "main",
      name: "Milk",
      state: "off",
      quantity: "1 l",
      added_at: "2026-11-01T09:00:00.000Z",
      sources: JSON.stringify([dal]),
    }),
  );
  const result = await add({ list: { id: "main" }, source: curry, items: [{ name: "milk" }] });
  expect(result.body).toMatchObject({ added: 1, alreadyNeeded: 0 });
  expect(item("main/milk")).toMatchObject({ state: "needed", quantity: "1 l", sources: [curry] });
});

test("a new list is created by name, and an unknown list id adds nothing", async () => {
  const { add, driver } = setup();
  const created = await add({ list: { name: "Dinner party" }, source: curry, items: [{ name: "Rice" }] });
  const list = created.body.list as { id: string; name: string };
  expect(list.name).toBe("Dinner party");
  expect(driver.exec("SELECT list_id FROM items")).toEqual([{ list_id: list.id }]);

  const missing = await add({ list: { id: "gone" }, source: curry, items: [{ name: "Rice" }] });
  expect(missing.status).toBe(404);
  expect(driver.exec("SELECT COUNT(*) AS n FROM items")[0]?.n).toBe(1);
});

test("a check records a purchase, an uncheck within six hours takes it back, and a later one keeps it", async () => {
  const { add, update, item } = setup();
  await add({ list: { id: "main" }, source: curry, items: [{ name: "Milk" }] });
  const milk = { list: { id: "main" }, items: [{ name: "milk", checked: true }] };
  await update(milk);
  expect(item("main/milk")).toMatchObject({ state: "checked", bought: [now.toISOString()] });

  await update({ ...milk, items: [{ name: "Milk", checked: false }] }, new Date(now.getTime() + 3600_000));
  expect(item("main/milk")).toMatchObject({ state: "needed", bought: [] });

  await update(milk);
  await update({ ...milk, items: [{ name: "Milk", checked: false }] }, new Date(now.getTime() + 7 * 3600_000));
  expect(item("main/milk")).toMatchObject({ state: "needed", bought: [now.toISOString()] });
});

test("a rename to a remembered name moves the item onto that row with the purchases of both", async () => {
  const { space, update, item } = setup();
  space.change((server) => {
    server.put("items", "main/milk", {
      list_id: "main",
      name: "Milk",
      quantity: "2",
      added_at: now.toISOString(),
      bought: JSON.stringify(["2026-11-20T08:00:00.000Z"]),
    });
    server.put("items", "main/oat milk", {
      list_id: "main",
      name: "Oat milk",
      state: "off",
      added_at: "2026-11-01T09:00:00.000Z",
      bought: JSON.stringify(["2026-11-10T08:00:00.000Z"]),
    });
  });
  const result = await update({ list: { id: "main" }, items: [{ name: "Milk", rename: "Oat Milk" }] });
  expect(result.body.items).toMatchObject([{ name: "Oat Milk", state: "needed", quantity: "2" }]);
  expect(item("main/milk")).toBeUndefined();
  expect(item("main/oat milk")?.bought).toEqual(["2026-11-10T08:00:00.000Z", "2026-11-20T08:00:00.000Z"]);
});

test("a remove with a source takes back only that source's add", async () => {
  const { add, remove, item, space } = setup();
  space.change((server) =>
    server.put("items", "main/salt", { list_id: "main", name: "Salt", added_at: now.toISOString() }),
  );
  await add({ list: { id: "main" }, source: curry, items: [{ name: "Onion" }, { name: "Rice" }] });
  await add({ list: { id: "main" }, source: dal, items: [{ name: "Onion" }] });

  const result = await remove({
    list: { id: "main" },
    source: curry,
    items: [{ name: "Onion" }, { name: "Rice" }, { name: "Salt" }, { name: "Saffron" }],
  });
  expect(result.body).toMatchObject({ removed: 1, kept: 2, missing: ["Saffron"] });
  expect(item("main/onion")).toMatchObject({ state: "needed", sources: [dal] });
  expect(item("main/rice")).toBeUndefined();
  expect(item("main/salt")).toMatchObject({ state: "needed" });
});

test("readItems preserves virtual main list, renamed main list, ordering, and hides off items", () => {
  const { driver, space } = setup();
  space.change((server) => {
    server.put("items", "main/milk", {
      list_id: "main",
      name: "Milk",
      state: "needed",
      added_at: "2026-11-27T12:00:00.000Z",
    });
    server.put("items", "main/apples", {
      list_id: "main",
      name: "Apples",
      state: "checked",
      added_at: "2026-11-27T11:00:00.000Z",
    });
    server.put("items", "main/old", {
      list_id: "main",
      name: "Old",
      state: "off",
      added_at: "2026-11-27T10:00:00.000Z",
    });
  });

  const virtual = readItems(driver, "main");
  expect(virtual.list).toEqual({ id: "main", name: "Groceries" });
  expect(virtual.items.map((item) => item.name)).toEqual(["Apples", "Milk"]);

  space.change((server) =>
    server.put("lists", "main", {
      name: "Market",
      grouping: "category",
      category_order: "[]",
      position: 0,
      created_at: now.toISOString(),
    }),
  );
  expect(readItems(driver, "main").list).toEqual({ id: "main", name: "Market" });
  expect(() => readItems(driver, "missing")).toThrow("No such list");
});
