<p align="center"><img src="docs/assets/icon.svg" alt="The ShopALotl mascot, an orange axolotl checking a shopping list" width="140"></p>

# ShopALotl

An offline-first shopping list for iOS and macOS, built for one owner. Adding, checking, editing, and removing an item each take one gesture, and nothing waits on the network.

- **Add fast.** Type in the bar at the bottom. `2 milk, eggs x12, tahini (the good one)` adds three items with their amounts and a note. Matches from what you bought before and from a built-in grocery catalog appear as you type, best match nearest your thumb.
- **Sorted by aisle.** A new item files itself under its aisle. The catalog knows common groceries, the on-device model (Apple Intelligence) files the rest, and a correction you make sticks for that name on every list.
- **It learns your staples.** Items you buy on a rhythm show up as one-tap chips above the add bar when they are due.
- **Several lists.** A shopping list sorts by aisle in the order you set for that store. A plain list, such as a packing list, keeps the order you add things in.
- **Siri, Shortcuts, and Control Center.** "Add to ShopALotl", then "milk, 2 eggs and bread", adds three items; check off, remove, and "what's on my Groceries" work the same way. Control Center has Quick Add and a one-tap staple.
- **Other apps.** The owner's other apps read and change lists over the server (`docs/api.md`).
- **Synced.** Your data lives in a SQLite file on the device and syncs through one Cloudflare Worker at `https://shopalotl.stf.lol`.

## Run it

Requires Xcode 27 and Bun.

```sh
bun install
./scripts/run -t simulator   # builds, launches, and starts the local sync server
./scripts/run                # on a connected iPhone, synced with production
```

A device build needs this Mac's env-manager access for production's address and token. `./scripts/run --targets` lists devices and simulators.

A push to `master` that touches the app uploads a build to TestFlight. `bun run testflight` uploads one from this Mac.

## Test it

```sh
swift test        # the app's logic, on macOS
bun run test      # the server
bun run typecheck
bun run lint      # oxlint fixes
```

The hooks, installed by `bun install`, run them on what changed: `swift test` before a push, the rest before a commit. CI runs all but `swift test` again on every push.

## Where things are

| Path          | What it holds                                                                                                                                                   |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Sources/App` | The SwiftUI app: `Logic` (pure rules), `Store` (writes and the list model), `Screens`, `Sync`                                                                   |
| `server`      | The Worker, the local server, and `schema.ts`, the tables for both sides                                                                                        |
| `scripts`     | `run` (launcher), `icons` (renders the icon from `docs/assets/icon.svg`), `archive` (the TestFlight build), `ios-env.ts`, `testflight.ts`, `verify-secrets.ts` (they read their environment) |

`AGENTS.md` covers the app's rules, sync, the environment, simulators, TestFlight, Feedback, and ProcrastiMate. Shake the phone to send feedback as an image, a GitHub issue, or a task in ProcrastiMate's `ShopALotl` project.
