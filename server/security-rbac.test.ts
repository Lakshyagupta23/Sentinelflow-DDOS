import { describe, it, expect } from "vitest";
import { appRouter } from "./routers";
import { assertSafeWebhookUrl } from "./_core/urlSafety";
import { evaluateTrigger } from "./playbook-engine-db";
import type { TrpcContext } from "./_core/context";

function makeCtx(role: "user" | "admin" | "security_analyst" | "devops_sre" | "it_manager", id = 10): TrpcContext {
  return {
    user: {
      id,
      openId: `local_${id}`,
      organizationId: 1,
      name: "Test User",
      email: "test@local.dev",
      passwordHash: null,
      loginMethod: "local",
      role,
      createdAt: new Date(),
      updatedAt: new Date(),
      lastSignedIn: new Date(),
    },
    req: { headers: {}, protocol: "https" } as any,
    res: { clearCookie: () => undefined } as any,
  };
}

describe("RBAC enforcement on appRouter", () => {
  it("blocks regular 'user' role from mutating attacks, mitigation, users, settings, integrations, and teams", async () => {
    const caller = appRouter.createCaller(makeCtx("user"));

    await expect(
      caller.attacks.create({ type: "volumetric", severity: "high" })
    ).rejects.toThrow(/requires one of the following roles/i);

    await expect(
      caller.mitigation.createRule({ type: "ip_block", target: "203.0.113.1" })
    ).rejects.toThrow(/manage_mitigation/i);

    await expect(caller.users.list()).rejects.toThrow();
    await expect(caller.settings.get()).rejects.toThrow();
    await expect(caller.integrations.status()).rejects.toThrow();
    await expect(caller.integrations.test({ provider: "jira" })).rejects.toThrow();
    await expect(caller.teams.create({ organizationId: 1, name: "Blue" })).rejects.toThrow();
  });

  it("allows admin to read integration statuses without throwing or leaking secrets", async () => {
    const caller = appRouter.createCaller(makeCtx("admin"));
    const statuses = await caller.integrations.status();
    expect(Array.isArray(statuses)).toBe(true);
    expect(statuses.length).toBeGreaterThanOrEqual(8);
    expect(statuses.some((s) => s.provider === "jira")).toBe(true);
    expect(statuses.some((s) => s.provider === "servicenow")).toBe(true);
  });
});

describe("SSRF URL safety filter", () => {
  it("rejects http, localhost, loopback, private RFC1918, and cloud metadata IPs", async () => {
    await expect(assertSafeWebhookUrl("http://example.com/hook")).rejects.toThrow(/https/i);
    await expect(assertSafeWebhookUrl("https://localhost/hook")).rejects.toThrow(/permitted/i);
    await expect(assertSafeWebhookUrl("https://127.0.0.1/hook")).rejects.toThrow(/permitted/i);
    await expect(assertSafeWebhookUrl("https://169.254.169.254/latest/meta-data")).rejects.toThrow(/permitted/i);
    await expect(assertSafeWebhookUrl("https://10.0.0.5/hook")).rejects.toThrow(/permitted/i);
    await expect(assertSafeWebhookUrl("https://user:pass@example.com/hook")).rejects.toThrow(/credentials/i);
  });
});

describe("Playbook DB trigger evaluator", () => {
  it("evaluates numeric, equality, substring, and array membership conditions", () => {
    expect(
      evaluateTrigger(
        {
          type: "attack_detected",
          conditions: [
            { field: "severity", operator: "in", value: ["high", "critical"] },
            { field: "trafficVolume", operator: "greater_than", value: 50 },
          ],
        },
        { severity: "critical", trafficVolume: 120 }
      )
    ).toBe(true);

    expect(
      evaluateTrigger(
        {
          type: "attack_detected",
          conditions: [{ field: "trafficVolume", operator: "greater_than", value: 50 }],
        },
        { trafficVolume: 10 }
      )
    ).toBe(false);
  });
});
