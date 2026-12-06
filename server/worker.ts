import type { DurableObjectNamespace, DurableObjectState } from "@cloudflare/workers-types";
import {
  createQuotaGate,
  isQuotaExceededError,
  QUOTA_TRIP_PATH,
  quotaTrippedResponse,
  SpaceObject,
} from "sync-engine/cloudflare";
import { handleSpaceRoute, isSpaceRoute, SHOPALOTL_SERVER_MIGRATION } from "./items-api";
import { handle } from "./api";
import { parseConfig, type Config, type Settings } from "./config";
import { schema } from "./schema";

type Env = Settings & { SPACE: DurableObjectNamespace };

/** The owner's one space: a SQLite-backed Durable Object holding every synced table. */
export class Space extends SpaceObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    const config = configOf(env);
    super(ctx, env, schema, {
      serverMigration: SHOPALOTL_SERVER_MIGRATION,
      quota: {
        project: "shopalotl",
        webhook: config.quotaWebhook ?? undefined,
        tripSecret: config.quotaTripSecret ?? undefined,
      },
    });
  }

  override async fetch(request: Request): Promise<Response> {
    if (!isSpaceRoute(request)) return super.fetch(request);
    try {
      this.quota?.assertAdmitted();
      this.ensureMigrated();
      return await handleSpaceRoute(request, this.space, this.driver);
    } catch (error) {
      if (isQuotaExceededError(error)) return quotaTrippedResponse(error);
      throw error;
    }
  }
}

const configs = new WeakMap<Env, Config>();
/** Parsed once per bindings object, which the runtime keeps for the isolate's life. */
function configOf(env: Env): Config {
  let config = configs.get(env);
  if (!config) {
    config = parseConfig(env);
    configs.set(env, config);
  }
  return config;
}

const quotaGate = createQuotaGate({ project: "shopalotl" });

/** The stub speaks the Workers Request and Response types, which this tsconfig's Bun globals do not know. */
const owner = (env: Env) =>
  env.SPACE.get(env.SPACE.idFromName("owner")) as unknown as {
    fetch(input: Request): Promise<Response>;
  };

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      // Before routing, so a misconfigured deploy fails every request and logs the missing setting.
      const config = configOf(env);
      const { pathname } = new URL(request.url);
      if (request.method === "POST" && pathname === QUOTA_TRIP_PATH) {
        const res = await owner(env).fetch(request);
        if (res.ok) quotaGate.trip(new Date().toISOString().slice(0, 10));
        return res;
      }
      return await handle(request, {
        config,
        async engine(req) {
          const blocked = quotaGate.check(req);
          if (blocked) return blocked;
          return quotaGate.observe(await owner(env).fetch(req));
        },
      });
    } catch (error) {
      console.error(error);
      return Response.json({ ok: false, error: "Internal error" }, { status: 500 });
    }
  },
};
