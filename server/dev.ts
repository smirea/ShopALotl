/**
 * The local server: `bun run start:server`. It runs the same `handle` as the Worker over a space in one SQLite file
 * per checkout, so the main checkout and every worktree keep their own data.
 */
import { mkdirSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { bunSqlite } from "sync-engine/bun-sqlite";
import { createSpace, handleSync, LIVE_PROTOCOL } from "sync-engine/core";
import { handleSpaceRoute, isSpaceRoute, SHOPALOTL_SERVER_MIGRATION } from "./items-api";
import { handle } from "./api";
import { parseConfig } from "./config";
import env from "./env";
import { schema } from "./schema";

const root = join(import.meta.dir, "..");
const file = join(root, ".data", `${basename(root)}.sqlite`);
mkdirSync(dirname(file), { recursive: true });

const config = parseConfig(env);
const driver = bunSqlite(file);
let publishHead: ((head: number) => void) | null = null;
const space = createSpace(driver, schema, {
  serverMigration: SHOPALOTL_SERVER_MIGRATION,
  onHead: (head) => publishHead?.(head),
});
space.migrate();

const server = Bun.serve({
  development: config.environment === "development",
  port: env.API_PORT,
  fetch: (original, server) =>
    handle<undefined>(original, {
      config,
      async engine(request) {
        if (request.headers.get("upgrade")?.toLowerCase() === "websocket") {
          // Echo the subprotocol only when offered: the Swift client offers none and fails the handshake on an echo.
          const offered = request.headers
            .get("sec-websocket-protocol")
            ?.split(",")
            .some((protocol) => protocol.trim() === LIVE_PROTOCOL);
          const headers = offered ? { "Sec-WebSocket-Protocol": LIVE_PROTOCOL } : undefined;
          // Bun upgrades only the request it was handed, not the copy `handle` made without the `/api` prefix.
          if (server.upgrade(original, { headers, data: undefined })) return undefined;
          return Response.json(
            { ok: false, error: "Expected a WebSocket upgrade" },
            { status: 400 },
          );
        }
        return isSpaceRoute(request)
          ? await handleSpaceRoute(request, space, driver)
          : await handleSync(space, request);
      },
    }),
  websocket: {
    open(ws) {
      ws.subscribe("live");
      ws.send(JSON.stringify({ head: space.head(), space: space.space() }));
    },
    message(ws, message) {
      if (message === "ping") ws.send("pong");
    },
  },
});
publishHead = (head) => server.publish("live", JSON.stringify({ head }));

console.log(`Server running at ${server.url.href} over ${file}`);
