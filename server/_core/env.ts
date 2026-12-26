function normalizeServiceUrl(raw: string | undefined, fallback: string): string {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return fallback;
  if (/^https?:\/\//i.test(trimmed)) return trimmed.replace(/\/+$/, "");
  // Render's fromService.property: host omits the scheme.
  return `https://${trimmed.replace(/\/+$/, "")}`;
}

export const ENV = {
  appId: process.env.APP_ID ?? "sentinelflow",
  appBaseUrl: process.env.APP_BASE_URL ?? "",
  cookieSecret:
    process.env.JWT_SECRET ??
    (process.env.NODE_ENV === "production" ? "" : "sentinelflow-dev-secret-change-in-production-32b"),
  databaseUrl: process.env.DATABASE_URL ?? "",
  ownerOpenId: process.env.OWNER_OPEN_ID ?? "",
  ownerWebhookUrl: process.env.OWNER_WEBHOOK_URL ?? "",
  isProduction: process.env.NODE_ENV === "production",
  mlServiceUrl: normalizeServiceUrl(process.env.ML_SERVICE_URL, "http://127.0.0.1:5000"),
  mlApiKey: process.env.ML_API_KEY ?? "",
  ingestApiKey: process.env.INGEST_API_KEY ?? "",
  googleClientId: process.env.GOOGLE_CLIENT_ID ?? "",
  googleClientSecret: process.env.GOOGLE_CLIENT_SECRET ?? "",
  githubClientId: process.env.GITHUB_CLIENT_ID ?? "",
  githubClientSecret: process.env.GITHUB_CLIENT_SECRET ?? "",
};
