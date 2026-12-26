import { describe, expect, it } from "vitest";
import { InMemoryRateLimitStore, RateLimiter } from "./middleware/rate-limit";
import { evaluateAlertRule } from "./advanced-services";
import { openApiSpec } from "./openapi";

describe("Audit regression fixes", () => {
  it("InMemoryRateLimitStore preserves original resetTime within active window", async () => {
    const store = new InMemoryRateLimitStore();
    await store.set("ip:/api", 1, 5000);
    const firstReset = await store.getResetTime("ip:/api");
    await new Promise((r) => setTimeout(r, 30));
    await store.set("ip:/api", 2, 5000);
    const secondReset = await store.getResetTime("ip:/api");
    expect(firstReset).not.toBeNull();
    expect(secondReset).toBe(firstReset);
  });

  it("RateLimiter enforces maxRequests and resets cleanly", async () => {
    const limiter = new RateLimiter({ windowMs: 1000, maxRequests: 2 });
    expect((await limiter.isAllowed("1.1.1.1", "/api/test")).allowed).toBe(true);
    expect((await limiter.isAllowed("1.1.1.1", "/api/test")).allowed).toBe(true);
    expect((await limiter.isAllowed("1.1.1.1", "/api/test")).allowed).toBe(false);
    await limiter.reset("1.1.1.1", "/api/test");
    expect((await limiter.isAllowed("1.1.1.1", "/api/test")).allowed).toBe(true);
    limiter.destroy();
  });

  it("evaluateAlertRule compares numbers numerically and guards undefined contains", async () => {
    const gtRule = {
      id: 1,
      ruleId: "r1",
      organizationId: 1,
      name: "Numeric GT",
      description: null,
      conditions: [{ field: "trafficVolume", operator: "greater_than", value: "20" }],
      logicalOperator: "AND",
      actions: [],
      isActive: true,
      createdBy: 1,
      createdAt: new Date(),
      updatedAt: new Date(),
    } as any;
    expect(await evaluateAlertRule(gtRule, { trafficVolume: "100" })).toBe(true);
    expect(await evaluateAlertRule(gtRule, { trafficVolume: "5" })).toBe(false);
    expect(await evaluateAlertRule(gtRule, { trafficVolume: "not-a-number" })).toBe(false);

    const containsRule = {
      ...gtRule,
      conditions: [{ field: "sourceCountry", operator: "contains", value: "undef" }],
    };
    expect(await evaluateAlertRule(containsRule, {})).toBe(false);
  });

  it("openApiSpec removes deleted SSE endpoint and uses GET for tRPC queries", () => {
    const paths = openApiSpec.paths as Record<string, Record<string, unknown>>;
    expect(paths["/api/notifications/sse"]).toBeUndefined();
    expect(paths["/trpc/attacks.list"]?.get).toBeDefined();
    expect(paths["/trpc/attacks.list"]?.post).toBeUndefined();
    expect(paths["/trpc/threatIntel.getByIp"]?.get).toBeDefined();
    expect(paths["/trpc/threatIntel.getByIp"]?.post).toBeUndefined();
  });
});
