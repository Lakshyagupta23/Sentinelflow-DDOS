import { describe, it, expect, vi, beforeEach } from "vitest";
import { appRouter } from "./routers";
import { generateSignature, verifySignature } from "./webhooks-db";
import { evaluateTrigger } from "./playbook-engine-db";
import { evaluateAlertRule } from "./advanced-services";
import type { TrpcContext } from "./_core/context";

function makeContext(overrides?: Partial<NonNullable<TrpcContext["user"]>> | null): TrpcContext {
  const user =
    overrides === null
      ? null
      : {
          id: 10,
          openId: "local_test_user",
          organizationId: 1,
          name: "Test User",
          email: "test@example.com",
          loginMethod: "email",
          role: "user" as const,
          createdAt: new Date(),
          updatedAt: new Date(),
          lastSignedIn: new Date(),
          ...overrides,
        };

  return {
    user,
    req: { headers: {}, protocol: "https" } as any,
    res: { clearCookie: vi.fn(), cookie: vi.fn() } as any,
  };
}

describe("Real tRPC API, Security & Engine Tests", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("tRPC Authentication & RBAC (appRouter.createCaller)", () => {
    it("allows public system.health without authentication", async () => {
      const caller = appRouter.createCaller(makeContext(null));
      const res = await caller.system.health({ timestamp: Date.now() });
      expect(res).toEqual({ ok: true });
    });

    it("rejects unauthenticated access to protected endpoints", async () => {
      const caller = appRouter.createCaller(makeContext(null));
      await expect(caller.attacks.list({ limit: 5 })).rejects.toThrow(/login|auth|UNAUTHORIZED/i);
      await expect(caller.monitoring.summary()).rejects.toThrow(/login|auth|UNAUTHORIZED/i);
    });

    it("rejects non-admin access to admin-only routers (users, settings, integrations, webhooks, auditLogs)", async () => {
      const caller = appRouter.createCaller(makeContext({ role: "security_analyst" }));
      await expect(caller.users.list()).rejects.toThrow(/permission|admin|FORBIDDEN/i);
      await expect(caller.settings.get()).rejects.toThrow(/permission|admin|FORBIDDEN/i);
      await expect(caller.integrations.status()).rejects.toThrow(/permission|admin|FORBIDDEN/i);
      await expect(caller.webhooks.list({ organizationId: 1 })).rejects.toThrow(/permission|admin|FORBIDDEN/i);
      await expect(caller.auditLogs.list({ limit: 10 })).rejects.toThrow(/permission|admin|FORBIDDEN/i);
    });

    it("allows admin to read integrations status without leaking env secrets", async () => {
      const prev = process.env.ABUSEIPDB_API_KEY;
      process.env.ABUSEIPDB_API_KEY = "do-not-expose-me-12345";
      try {
        const caller = appRouter.createCaller(makeContext({ role: "admin" }));
        const statuses = await caller.integrations.status();
        expect(statuses.length).toBeGreaterThanOrEqual(8);
        expect(JSON.stringify(statuses)).not.toContain("do-not-expose-me-12345");
      } finally {
        if (prev === undefined) delete process.env.ABUSEIPDB_API_KEY;
        else process.env.ABUSEIPDB_API_KEY = prev;
      }
    });

    it("validates Zod input bounds on attacks.create and traffic.record", async () => {
      const caller = appRouter.createCaller(makeContext({ role: "admin" }));
      await expect(
        caller.attacks.create({ type: "volumetric", severity: "invalid" as any })
      ).rejects.toThrow();
      await expect(
        caller.traffic.record({
          trafficVolume: -5,
          requestRate: 100,
          protocolBreakdown: { http: 100 },
        })
      ).rejects.toThrow();
    });

    it("prevents admin from deleting their own active account", async () => {
      const caller = appRouter.createCaller(makeContext({ id: 42, role: "admin" }));
      await expect(caller.users.delete({ userId: 42 })).rejects.toThrow(/own active admin/i);
    });

    it("returns live HealthChecker & MetricsCollector structure from monitoring.summary", async () => {
      const caller = appRouter.createCaller(makeContext({ role: "admin" }));
      const summary = await caller.monitoring.summary();
      expect(summary.health).toHaveProperty("status");
      expect(summary.health).toHaveProperty("uptime");
      expect(summary.metrics).toHaveProperty("apiMetrics");
      expect(summary.metrics).toHaveProperty("webhookMetrics");
      expect(summary.platform).toHaveProperty("dbConnected");
    });

    it("enforces role restrictions on mitigation.deleteRule and alertConfig creation", async () => {
      const readOnly = appRouter.createCaller(makeContext({ role: "user" }));
      await expect(readOnly.mitigation.deleteRule({ ruleId: "rule_123" })).rejects.toThrow(/permission/i);
      await expect(
        readOnly.alertConfig.create({
          eventType: "attack_detected",
          threshold: -1,
          notificationChannels: ["slack"],
        })
      ).rejects.toThrow();
    });
  });

  describe("Webhook HMAC Signing (server/webhooks-db.ts)", () => {
    it("generates and verifies matching SHA-256 HMAC signatures securely", () => {
      const payload = JSON.stringify({ event: "attack_detected", attackId: "atk_1" });
      const secret = "unit-test-hmac-secret-key";
      const sig = generateSignature(payload, secret);
      expect(verifySignature(payload, sig, secret)).toBe(true);
      expect(verifySignature(payload, sig, "wrong-secret")).toBe(false);
      expect(verifySignature(payload + " ", sig, secret)).toBe(false);
      expect(verifySignature(payload, "short", secret)).toBe(false);
    });
  });

  describe("Playbook Trigger Evaluation (server/playbook-engine-db.ts)", () => {
    it("evaluates conditions accurately across equals, greater_than, less_than, contains, in", () => {
      expect(evaluateTrigger({ type: "attack_detected" }, {})).toBe(true);
      expect(
        evaluateTrigger(
          {
            type: "attack_detected",
            conditions: [
              { field: "severity", operator: "in", value: ["high", "critical"] },
              { field: "trafficVolume", operator: "greater_than", value: 25 },
              { field: "sourceIp", operator: "contains", value: "198.51." },
            ],
          },
          { severity: "critical", trafficVolume: 80, sourceIp: "198.51.100.7" }
        )
      ).toBe(true);

      expect(
        evaluateTrigger(
          {
            type: "attack_detected",
            conditions: [{ field: "trafficVolume", operator: "less_than", value: 10 }],
          },
          { trafficVolume: 50 }
        )
      ).toBe(false);
    });
  });

  describe("Alert Rule Evaluation (server/advanced-services.ts)", () => {
    it("evaluates AND and OR logical operators numerically", async () => {
      const base = {
        id: 1,
        ruleId: "rule_1",
        organizationId: 1,
        name: "Multi-condition",
        description: null,
        actions: [],
        isActive: true,
        createdBy: 1,
        createdAt: new Date(),
        updatedAt: new Date(),
      } as any;

      expect(
        await evaluateAlertRule(
          {
            ...base,
            logicalOperator: "AND",
            conditions: [
              { field: "severity", operator: "equals", value: "high" },
              { field: "trafficVolume", operator: "greater_than", value: "10" },
            ],
          },
          { severity: "high", trafficVolume: "100" }
        )
      ).toBe(true);

      expect(
        await evaluateAlertRule(
          {
            ...base,
            logicalOperator: "OR",
            conditions: [
              { field: "severity", operator: "equals", value: "critical" },
              { field: "trafficVolume", operator: "greater_than", value: "10" },
            ],
          },
          { severity: "low", trafficVolume: "12" }
        )
      ).toBe(true);
    });
  });
});
