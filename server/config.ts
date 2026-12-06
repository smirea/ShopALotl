/**
 * Settings parsed once at the boundary. The Bun server reads them from the generated `env.ts`, the Worker from its
 * bindings, so this file imports neither. Secrets stay optional in the env schema so `env-manager gen --local` works
 * offline and in CI; production refuses to start without them instead of failing on the first request that reads one.
 */
export const REQUIRED_IN_PRODUCTION = ["OWNER_TOKEN", "GITHUB_TOKEN"] as const;
export const OPTIONAL_WORKER_SECRETS = [
  "QUOTA_REVIEW_WEBHOOK_URL",
  "QUOTA_REVIEW_HMAC_SECRET",
  "QUOTA_TRIP_SECRET",
] as const;

/** The owner bearer of every local server and the tests. Never valid in production. */
export const DEV_OWNER_TOKEN = "insecure-local-dev-owner-token";

type Environment = "development" | "production";

export type Settings = Partial<
  Record<
    "APP_ENV" | (typeof REQUIRED_IN_PRODUCTION)[number] | (typeof OPTIONAL_WORKER_SECRETS)[number],
    string
  >
>;

export type Config = {
  environment: Environment;
  ownerToken: string;
  /** Files the Feedback editor's posts as issues (`feedback.ts`). Null in development without one, where it answers 503. */
  githubToken: string | null;
  quotaWebhook: { url: string; secret: string } | null;
  quotaTripSecret: string | null;
};

export function parseConfig(settings: Settings): Config {
  const read = (key: keyof Settings) => settings[key]?.trim() || undefined;
  const environment = read("APP_ENV") ?? "development";
  if (environment !== "development" && environment !== "production") {
    throw new Error(`APP_ENV must be development or production, not "${environment}"`);
  }
  if (environment === "production") {
    const missing = REQUIRED_IN_PRODUCTION.filter((key) => !read(key));
    if (missing.length) throw new Error(`Missing production settings: ${missing.join(", ")}`);
    if (read("OWNER_TOKEN") === DEV_OWNER_TOKEN)
      throw new Error("OWNER_TOKEN is the local development token");
  }
  const webhookUrl = read("QUOTA_REVIEW_WEBHOOK_URL");
  const webhookSecret = read("QUOTA_REVIEW_HMAC_SECRET");
  if ((webhookUrl && !webhookSecret) || (!webhookUrl && webhookSecret)) {
    throw new Error(
      "QUOTA_REVIEW_WEBHOOK_URL and QUOTA_REVIEW_HMAC_SECRET must either both be set or both be unset",
    );
  }
  return {
    environment,
    ownerToken: read("OWNER_TOKEN") ?? DEV_OWNER_TOKEN,
    githubToken: read("GITHUB_TOKEN") ?? null,
    quotaWebhook: webhookUrl && webhookSecret ? { url: webhookUrl, secret: webhookSecret } : null,
    quotaTripSecret: read("QUOTA_TRIP_SECRET") ?? null,
  };
}
