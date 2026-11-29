# Items API

How the owner's other apps read and change lists without a sync client: A Better Me adds a recipe's ingredients. `server/items-api.ts` serves every route below inside the owner's space (the Durable Object), so each change syncs to every device like a tap on the phone, and open apps are nudged over the live socket at once.

- Base URL: `https://shopalotl.stf.lol` in production; a simulator's Debug build points at the local server (`http://127.0.0.1:<API_PORT>`).
- Auth: `Authorization: Bearer <OWNER_TOKEN>` on every route. An app on the same iPhone reads both from the keychain item `shopalotl-link` (`SharedLink.swift`), with no setup.
- Errors answer `{ ok: false, error }`: `400` for a body that does not parse, `401` for a wrong token, `404` for an unknown list.
- Items are named, not addressed by id: a name matches the item whose name key (`NameKey`, ported to `server/name-key.ts`) it shares, so `creme fraiche` finds `Crème Fraîche`. An item is on the list when it is `needed` or `checked`; one taken off is remembered for suggestions and counts as missing here.
- `source` is `{ app, id, title }`, what in the calling app the items are for, such as `{ "app": "a-better-me", "id": "<recipe id>", "title": "Curry" }`. The app shows the first source's app icon on the row and lists every source in the item's editor.

## `GET /api/lists`

Every list in switcher order, the first list (`main`, Groceries) even before it has a row, with how many items each still needs.

```json
{ "lists": [{ "id": "main", "name": "Groceries", "needed": 4 }] }
```

## `GET /api/items?list=<id>`

What is on a list, needed and checked, in the order it was added.

```json
{
  "list": { "id": "main", "name": "Groceries" },
  "items": [
    {
      "name": "Onion",
      "state": "needed",
      "quantity": "2",
      "note": "",
      "addedAt": "2026-11-28T12:00:00.000Z",
      "sources": [{ "app": "a-better-me", "id": "r1", "title": "Curry" }]
    }
  ]
}
```

## `POST /api/add-items`

```json
{
  "list": { "id": "main" },
  "source": { "app": "a-better-me", "id": "r1", "title": "Curry" },
  "items": [{ "name": "Onion", "quantity": "2" }, { "name": "Rice" }]
}
```

`list` is `{ id }` or `{ name }`, which creates a list. Names that share a key are one item. An item already needed keeps its amount and gains the source; a remembered one comes back needed with only this source. Answers `{ list, added, alreadyNeeded }`.

## `POST /api/update-items`

Checks, unchecks, renames, and changes the amount or note of items on a list. Each entry names an item by its current name and sets only the fields it gives.

```json
{
  "list": { "id": "main" },
  "items": [
    { "name": "Garlic", "checked": true },
    { "name": "Onion", "quantity": "3" },
    { "name": "Coconut milk", "rename": "Coconut cream", "note": "full fat" }
  ]
}
```

A check records a purchase, which drives suggestions; an uncheck within six hours takes it back as a slip. A rename to a name another remembered item has moves the item onto that row, keeping the purchases of both. Answers `{ list, items, missing }`: each item asked about as it now reads, and the names not on the list.

## `POST /api/remove-items`

```json
{
  "list": { "id": "main" },
  "source": { "app": "a-better-me", "id": "r1", "title": "Curry" },
  "items": [{ "name": "Onion" }, { "name": "Rice" }]
}
```

Takes items off the list as a swipe does: one bought before stays remembered for suggestions, one never bought leaves nothing behind. `source` is optional. With it, only that source's add is taken back: an item it did not put on the list stays, and one another source (or recipe) still wants stays with the other sources, so removing a recipe's ingredients keeps the onions another recipe needs. Answers `{ list, removed, kept, missing }`.
