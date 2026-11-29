/** What the repository scripts share: the env-manager reader. No npm imports. */
import { spawnSync } from "node:child_process";
import { join } from "node:path";

export type Values = Record<string, string>;

/**
 * The project's values as env-manager resolves them: the local ones with `.env.override` on top, or a stored
 * environment's when `env` names one. A name in `only` that has no value fails, naming it. Nothing here parses a
 * values file: env-manager does the reading and hands over JSON.
 */
export function envValues(env?: string, only?: readonly string[]): Values {
  const args = [
    "values",
    ...(env ? ["--env", env] : []),
    ...(only ? ["--only", only.join(",")] : []),
  ];
  const result = spawnSync("env-manager", args, {
    encoding: "utf8",
    cwd: join(import.meta.dir, ".."),
  });
  if (result.status !== 0)
    throw new Error(
      `env-manager ${args.join(" ")} failed: ${(result.stderr || String(result.error)).trim()}`,
    );
  return JSON.parse(result.stdout) as Values;
}
