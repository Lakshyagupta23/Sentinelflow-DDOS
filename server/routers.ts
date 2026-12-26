import { COOKIE_NAME } from "@shared/const";
import { TRPCError } from "@trpc/server";
import { getSessionCookieOptions } from "./_core/cookies";
import { systemRouter } from "./_core/systemRouter";
import { publicProcedure, protectedProcedure, adminProcedure, router } from "./_core/trpc";
import { createPermissionBasedProcedure, createRoleBasedProcedure } from "./rbac";
import { z } from "zod";
import { nanoid } from "nanoid";
import * as db from "./db";
import { createAuditLog } from "./db";
import type { TrpcContext } from "./_core/context";

const requireOperator = createRoleBasedProcedure(["admin", "security_analyst", "devops_sre"]);
const requireMitigation = createPermissionBasedProcedure("manage_mitigation");
const requireAlertsWrite = createPermissionBasedProcedure("create_alerts");

async function assertOrgAccess(ctx: TrpcContext, organizationId: number) {
  if (!ctx.user) {
    throw new TRPCError({ code: "UNAUTHORIZED", message: "User not authenticated" });
  }
  if (ctx.user.role === "admin") return;
  const ok = await db.userBelongsToOrganization(ctx.user.id, organizationId);
  if (!ok) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "You do not have access to this organization.",
    });
  }
}

function makeLogId() {
  return `log_${nanoid(12)}`;
}

export const appRouter = router({
  system: systemRouter,
  auth: router({
    me: publicProcedure.query((opts) => opts.ctx.user),
    logout: publicProcedure.mutation(({ ctx }) => {
      const cookieOptions = getSessionCookieOptions(ctx.req);
      ctx.res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
      return { success: true } as const;
    }),
  }),

  // ============ Attack Detection Router ============
  attacks: router({
    list: protectedProcedure
      .input(z.object({ limit: z.number().min(1).max(500).default(10) }).optional())
      .query(async ({ input }) => {
        return await db.getRecentAttacks(input?.limit ?? 10);
      }),

    ongoing: protectedProcedure.query(async () => {
      return await db.getOngoingAttacks();
    }),

    getById: protectedProcedure
      .input(z.object({ attackId: z.string() }))
      .query(async ({ input }) => {
        return await db.getAttackById(input.attackId);
      }),

    create: protectedProcedure
      .input(z.object({
        type: z.enum(["volumetric", "protocol", "application_layer"]),
        severity: z.enum(["low", "medium", "high", "critical"]),
        sourceIp: z.string().optional(),
        destinationUrl: z.string().optional(),
        peakTraffic: z.number().optional(),
      }))
      .mutation(async ({ input, ctx }) => {
        requireOperator(ctx);
        const attackId = `atk_${nanoid(10)}`;
        const result = await db.createAttack({
          attackId,
          type: input.type,
          severity: input.severity,
          status: "ongoing",
          sourceIp: input.sourceIp,
          destinationUrl: input.destinationUrl,
          peakTraffic: input.peakTraffic !== undefined ? (input.peakTraffic.toString() as any) : undefined,
          startTime: new Date(),
        });

        await createAuditLog({
          logId: makeLogId(),
          userId: ctx.user?.id,
          action: "attack_detected",
          resourceType: "attack",
          resourceId: attackId,
          details: { type: input.type, severity: input.severity },
          ipAddress: ctx.req.headers["x-forwarded-for"] as string,
        });

        // Dispatch real configured integrations, alert rules, webhooks, and playbooks honestly
        const { dispatchSecurityEvent } = await import("./event-dispatcher");
        const dispatch = await dispatchSecurityEvent({
          eventType: "attack_detected",
          organizationId: ctx.user?.organizationId ?? 1,
          actorUserId: ctx.user?.id,
          attackId,
          type: input.type,
          severity: input.severity,
          sourceIp: input.sourceIp ?? "unknown",
          destinationUrl: input.destinationUrl ?? "unknown",
          trafficVolume: input.peakTraffic ?? 0,
          requestRate: 0,
        });

        return { attackId, result, integrations: dispatch.integrations, dispatch };
      }),

    updateStatus: protectedProcedure
      .input(z.object({
        attackId: z.string(),
        status: z.enum(["ongoing", "mitigated", "resolved"]),
      }))
      .mutation(async ({ input, ctx }) => {
        requireOperator(ctx);
        const result = await db.updateAttackStatus(input.attackId, input.status);

        await createAuditLog({
          logId: makeLogId(),
          userId: ctx.user?.id,
          action: "attack_status_updated",
          resourceType: "attack",
          resourceId: input.attackId,
          details: { newStatus: input.status },
          ipAddress: ctx.req.headers["x-forwarded-for"] as string,
        });

        return result;
      }),

    statistics: protectedProcedure
      .input(z.object({ days: z.number().min(1).max(365).default(30) }))
      .query(async ({ input }) => {
        return await db.getAttackStatistics(input.days);
      }),
  }),

  // ============ Real SQL Analytics Router ============
  analytics: router({
    summary: protectedProcedure
      .input(z.object({ days: z.number().min(1).max(365).default(30) }).optional())
      .query(async ({ input }) => {
        return await db.getAnalyticsSummary(input?.days ?? 30);
      }),
  }),

  // ============ Traffic Metrics Router ============
  traffic: router({
    recent: protectedProcedure
      .input(z.object({ limit: z.number().min(1).max(500).default(60) }).optional())
      .query(async ({ input }) => {
        return await db.getRecentTrafficMetrics(input?.limit ?? 60);
      }),

    range: protectedProcedure
      .input(z.object({ startTime: z.date(), endTime: z.date() }))
      .query(async ({ input }) => {
        return await db.getTrafficMetricsInRange(input.startTime, input.endTime);
      }),

    record: protectedProcedure
      .input(z.object({
        trafficVolume: z.number().min(0).max(1_000_000),
        requestRate: z.number().min(0).max(100_000_000),
        protocolBreakdown: z.record(z.string(), z.number()),
        sourceCountry: z.string().max(2).optional(),
      }))
      .mutation(async ({ input, ctx }) => {
        requireOperator(ctx);
        return await db.createTrafficMetric({
          timestamp: new Date(),
          trafficVolume: input.trafficVolume.toString() as any,
          requestRate: input.requestRate.toString() as any,
          protocolBreakdown: input.protocolBreakdown as any,
          sourceCountry: input.sourceCountry,
        });
      }),
  }),

  // ============ Alerts Router ============
  alerts: router({
    list: protectedProcedure
      .input(z.object({ limit: z.number().min(1).max(500).default(20) }).optional())
      .query(async ({ input }) => {
        return await db.getRecentAlerts(input?.limit ?? 20);
      }),

    unread: protectedProcedure.query(async () => {
      return await db.getUnreadAlerts();
    }),

    create: protectedProcedure
      .input(z.object({
        type: z.enum(["traffic_spike", "anomaly", "attack_detected", "threshold_exceeded"]),
        severity: z.enum(["low", "medium", "high", "critical"]),
        message: z.string(),
        attackId: z.number().optional(),
      }))
      .mutation(async ({ input, ctx }) => {
        requireAlertsWrite(ctx);
        const alertId = `alrt_${nanoid(10)}`;
        return await db.createAlert({
          alertId,
          type: input.type,
          severity: input.severity,
          message: input.message,
          attackId: input.attackId,
          isRead: false,
        });
      }),

    markAsRead: protectedProcedure
      .input(z.object({ alertId: z.number() }))
      .mutation(async ({ input, ctx }) => {
        requireOperator(ctx);
        return await db.markAlertAsRead(input.alertId);
      }),
  }),

  // ============ Mitigation Controls Router ============
  mitigation: router({
    rules: protectedProcedure.query(async () => {
      return await db.getAllMitigationRules();
    }),

    createRule: protectedProcedure
      .input(z.object({
        type: z.enum(["ip_block", "rate_limit", "captcha_challenge", "geo_block"]),
        target: z.string().min(1).max(255),
        threshold: z.number().optional(),
        duration: z.number().optional(),
      }))
      .mutation(async ({ input, ctx }) => {
        requireMitigation(ctx);
        const ruleId = `rule_${nanoid(10)}`;
        const result = await db.createMitigationRule({
          ruleId,
          type: input.type,
          target: input.target,
          threshold: input.threshold,
          duration: input.duration,
          createdBy: ctx.user?.id,
          isActive: true,
        });

        await createAuditLog({
          logId: makeLogId(),
          userId: ctx.user?.id,
          action: "mitigation_rule_created",
          resourceType: "mitigation_rule",
          resourceId: ruleId,
          details: { type: input.type, target: input.target },
          ipAddress: ctx.req.headers["x-forwarded-for"] as string,
        });

        return result;
      }),

    toggleRule: protectedProcedure
      .input(z.object({ ruleId: z.string(), isActive: z.boolean() }))
      .mutation(async ({ input, ctx }) => {
        requireMitigation(ctx);
        const result = await db.toggleMitigationRule(input.ruleId, input.isActive);

        await createAuditLog({
          logId: makeLogId(),
          userId: ctx.user?.id,
          action: "mitigation_rule_toggled",
          resourceType: "mitigation_rule",
          resourceId: input.ruleId,
          details: { isActive: input.isActive },
          ipAddress: ctx.req.headers["x-forwarded-for"] as string,
        });

        return result;
      }),

    deleteRule: protectedProcedure
      .input(z.object({ ruleId: z.string().min(1) }))
      .mutation(async ({ input, ctx }) => {
        requireMitigation(ctx);
        const result = await db.deleteMitigationRule(input.ruleId);

        await createAuditLog({
          logId: makeLogId(),
          userId: ctx.user?.id,
          action: "mitigation_rule_deleted",
          resourceType: "mitigation_rule",
          resourceId: input.ruleId,
          ipAddress: ctx.req.headers["x-forwarded-for"] as string,
        });

        return { success: true, result };
      }),
  }),

  // ============ Alert Configuration Router ============
  alertConfig: router({
    getUserConfigs: protectedProcedure.query(async ({ ctx }) => {
      if (!ctx.user?.id) return [];
      return await db.getUserAlertConfigs(ctx.user.id);
    }),

    create: protectedProcedure
      .input(z.object({
        eventType: z.string(),
        threshold: z.number().min(0),
        notificationChannels: z.array(z.string()).min(1),
      }))
      .mutation(async ({ input, ctx }) => {
        if (!ctx.user?.id) throw new TRPCError({ code: "UNAUTHORIZED" });
        return await db.createAlertConfig({
          userId: ctx.user.id,
          eventType: input.eventType,
          threshold: input.threshold.toString() as any,
          notificationChannels: input.notificationChannels as any,
          isEnabled: true,
        });
      }),

    toggle: protectedProcedure
      .input(z.object({ id: z.number().int().positive(), isEnabled: z.boolean() }))
      .mutation(async ({ input, ctx }) => {
        try {
          const res = await db.toggleAlertConfig(input.id, ctx.user.id, ctx.user.role === "admin", input.isEnabled);
          if (!res) throw new TRPCError({ code: "NOT_FOUND", message: "Alert configuration not found" });
          return res;
        } catch (err) {
          if (err instanceof Error && err.message === "FORBIDDEN") {
            throw new TRPCError({ code: "FORBIDDEN", message: "Not permitted to modify this alert configuration" });
          }
          throw err;
        }
      }),

    delete: protectedProcedure
      .input(z.object({ id: z.number().int().positive() }))
      .mutation(async ({ input, ctx }) => {
        try {
          const res = await db.deleteAlertConfig(input.id, ctx.user.id, ctx.user.role === "admin");
          if (!res) throw new TRPCError({ code: "NOT_FOUND", message: "Alert configuration not found" });
          return res;
        } catch (err) {
          if (err instanceof Error && err.message === "FORBIDDEN") {
            throw new TRPCError({ code: "FORBIDDEN", message: "Not permitted to delete this alert configuration" });
          }
          throw err;
        }
      }),
  }),

  // ============ Live Runtime Monitoring Router ============
  monitoring: router({
    summary: protectedProcedure.query(async () => {
      const { getHealthChecker } = await import("./monitoring/health");
      const { getMetricsCollector } = await import("./monitoring/metrics");
      const health = getHealthChecker().getHealthStatus();
      const metrics = getMetricsCollector().getSummary();
      const platform = await db.getPublicPlatformStatus();
      return { health, metrics, platform };
    }),
  }),

  // ============ Admin User Management Router ============
  users: router({
    list: adminProcedure.query(async () => {
      return await db.listUsersSafe();
    }),

    updateRole: adminProcedure
      .input(z.object({
        userId: z.number().int().positive(),
        role: z.enum(["user", "admin", "security_analyst", "devops_sre", "it_manager"]),
      }))
      .mutation(async ({ input, ctx }) => {
        const res = await db.updateUserRole(input.userId, input.role);
        await createAuditLog({
          logId: makeLogId(),
          userId: ctx.user.id,
          action: "user_role_updated",
          resourceType: "user",
          resourceId: String(input.userId),
          details: { role: input.role },
        });
        return res;
      }),

    delete: adminProcedure
      .input(z.object({ userId: z.number().int().positive() }))
      .mutation(async ({ input, ctx }) => {
        if (input.userId === ctx.user.id) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "You cannot delete your own active admin account." });
        }
        const res = await db.deleteUserById(input.userId);
        await createAuditLog({
          logId: makeLogId(),
          userId: ctx.user.id,
          action: "user_deleted",
          resourceType: "user",
          resourceId: String(input.userId),
        });
        return res;
      }),
  }),

  // ============ Admin System Settings Router ============
  settings: router({
    get: adminProcedure.query(async () => {
      return await db.getSystemSettingsMap();
    }),

    update: adminProcedure
      .input(z.object({
        platformName: z.string().min(1).max(80),
        maintenanceMode: z.boolean(),
        enableAutoBackup: z.boolean(),
        backupFrequency: z.enum(["hourly", "daily", "weekly", "monthly"]),
        enableEmailAlerts: z.boolean(),
        enableSlackAlerts: z.boolean(),
        enableWebhookAlerts: z.boolean(),
        alertRetentionDays: z.number().int().min(1).max(3650),
        sessionTimeoutMinutes: z.number().int().min(5).max(10080),
        enableMFA: z.boolean(),
        passwordMinLength: z.number().int().min(8).max(64),
        enforcePasswordHistory: z.boolean(),
        maxConnections: z.number().int().min(1).max(1000),
        queryTimeoutSeconds: z.number().int().min(1).max(300),
        enableQueryLogging: z.boolean(),
        rateLimit: z.number().int().min(10).max(1_000_000),
        rateLimitWindow: z.enum(["minute", "hour", "day"]),
        enableApiLogging: z.boolean(),
      }))
      .mutation(async ({ input, ctx }) => {
        const saved = await db.upsertSystemSettings(input, ctx.user.id);
        await createAuditLog({
          logId: makeLogId(),
          userId: ctx.user.id,
          action: "system_settings_updated",
          resourceType: "settings",
          resourceId: "platform_config",
          details: { platformName: input.platformName, maintenanceMode: input.maintenanceMode },
        });
        return saved;
      }),
  }),

  // ============ Admin External Integrations Status & Live Test Router ============
  integrations: router({
    status: adminProcedure.query(async () => {
      const { getIntegrationStatuses } = await import("./integrations/manager");
      return getIntegrationStatuses();
    }),

    test: adminProcedure
      .input(z.object({
        provider: z.enum(["jira", "servicenow", "slack", "pagerduty", "splunk", "abuseipdb", "otx", "shodan"]),
      }))
      .mutation(async ({ input }) => {
        const { integrationManager } = await import("./integrations/manager");
        return await integrationManager.testProvider(input.provider);
      }),
  }),

  // ============ Audit Logs Router ============
  auditLogs: router({
    list: adminProcedure
      .input(z.object({ limit: z.number().min(1).max(500).default(50) }).optional())
      .query(async ({ input }) => {
        return await db.getRecentAuditLogs(input?.limit ?? 50);
      }),
  }),

  // ============ Attack Vectors Router ============
  vectors: router({
    topIps: protectedProcedure
      .input(z.object({ limit: z.number().default(10) }).optional())
      .query(async ({ input }) => {
        return await db.getTopAttackVectors("source_ip", input?.limit ?? 10);
      }),
    topUrls: protectedProcedure
      .input(z.object({ limit: z.number().default(10) }).optional())
      .query(async ({ input }) => {
        return await db.getTopAttackVectors("destination_url", input?.limit ?? 10);
      }),
    topUserAgents: protectedProcedure
      .input(z.object({ limit: z.number().default(10) }).optional())
      .query(async ({ input }) => {
        return await db.getTopAttackVectors("user_agent", input?.limit ?? 10);
      }),
    topCountries: protectedProcedure
      .input(z.object({ limit: z.number().default(10) }).optional())
      .query(async ({ input }) => {
        return await db.getTopAttackVectors("country", input?.limit ?? 10);
      }),
  }),

  // ============ Real-Time Updates Router ============
  realtime: router({
    recentAttacks: protectedProcedure
      .input(z.object({ limit: z.number().default(10) }).optional())
      .query(async ({ input }) => {
        const advFeatures = await import("./advanced-features");
        return await advFeatures.getRecentAttacks(input?.limit ?? 10);
      }),
    recentMetrics: protectedProcedure
      .input(z.object({ limit: z.number().default(50) }).optional())
      .query(async ({ input }) => {
        const advFeatures = await import("./advanced-features");
        return await advFeatures.getRecentTrafficMetrics(input?.limit ?? 50);
      }),
    recentAlerts: protectedProcedure
      .input(z.object({ limit: z.number().default(20) }).optional())
      .query(async ({ input }) => {
        const advFeatures = await import("./advanced-features");
        return await advFeatures.getRecentAlerts(input?.limit ?? 20);
      }),
  }),

  // ============ Playbooks Router ============
  playbooks: router({
    list: protectedProcedure
      .input(z.object({ organizationId: z.number() }))
      .query(async ({ input, ctx }) => {
        await assertOrgAccess(ctx, input.organizationId);
        const advFeatures = await import("./advanced-features");
        return await advFeatures.getPlaybooksByOrganization(input.organizationId);
      }),

    getById: protectedProcedure
      .input(z.object({ playbookId: z.string() }))
      .query(async ({ input, ctx }) => {
        const advFeatures = await import("./advanced-features");
        const pb = await advFeatures.getPlaybookById(input.playbookId);
        if (pb) await assertOrgAccess(ctx, pb.organizationId);
        return pb;
      }),

    create: protectedProcedure
      .input(z.object({
        organizationId: z.number(),
        name: z.string().min(1),
        description: z.string().optional(),
        attackType: z.enum(["volumetric", "protocol", "application_layer", "custom"]),
        steps: z.array(z.object({
          action: z.string(),
          description: z.string(),
          parameters: z.record(z.string(), z.any()).optional(),
        })),
      }))
      .mutation(async ({ input, ctx }) => {
        requireOperator(ctx);
        await assertOrgAccess(ctx, input.organizationId);
        const advFeatures = await import("./advanced-features");
        return await advFeatures.createPlaybook({
          ...input,
          createdBy: ctx.user.id,
        });
      }),

    execute: protectedProcedure
      .input(z.object({ playbookId: z.number(), attackId: z.number().optional() }))
      .mutation(async ({ input, ctx }) => {
        requireOperator(ctx);
        const advFeatures = await import("./advanced-features");
        const pb = await advFeatures.getPlaybookByNumericId(input.playbookId);
        if (!pb) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Playbook not found" });
        }
        await assertOrgAccess(ctx, pb.organizationId);
        return await advFeatures.executePlaybook({
          playbookId: input.playbookId,
          attackId: input.attackId,
          executedBy: ctx.user.id,
        });
      }),

    history: protectedProcedure
      .input(z.object({ playbookId: z.number(), limit: z.number().default(10) }))
      .query(async ({ input, ctx }) => {
        const advFeatures = await import("./advanced-features");
        const pb = await advFeatures.getPlaybookByNumericId(input.playbookId);
        if (!pb) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Playbook not found" });
        }
        await assertOrgAccess(ctx, pb.organizationId);
        return await advFeatures.getPlaybookExecutionHistory(input.playbookId, input.limit);
      }),
  }),

  // ============ Organizations Router ============
  organizations: router({
    create: protectedProcedure
      .input(z.object({
        name: z.string().min(1),
        description: z.string().optional(),
        logo: z.string().optional(),
        website: z.string().optional(),
      }))
      .mutation(async ({ input, ctx }) => {
        const advFeatures = await import("./advanced-features");
        return await advFeatures.createOrganization({
          ...input,
          ownerId: ctx.user.id,
        });
      }),

    getById: protectedProcedure
      .input(z.object({ orgId: z.string() }))
      .query(async ({ input, ctx }) => {
        const advFeatures = await import("./advanced-features");
        const org = await advFeatures.getOrganizationById(input.orgId);
        if (org) await assertOrgAccess(ctx, org.id);
        return org;
      }),

    myOrganizations: protectedProcedure.query(async ({ ctx }) => {
      const advFeatures = await import("./advanced-features");
      return await advFeatures.getUserOrganizations(ctx.user.id);
    }),

    addMember: adminProcedure
      .input(z.object({
        organizationId: z.number(),
        userId: z.number(),
        role: z.enum(["owner", "admin", "member"]),
      }))
      .mutation(async ({ input }) => {
        const advFeatures = await import("./advanced-features");
        return await advFeatures.addOrganizationMember(input);
      }),
  }),

  // ============ Alert Rules Router ============
  alertRules: router({
    list: protectedProcedure
      .input(z.object({ organizationId: z.number() }))
      .query(async ({ input, ctx }) => {
        await assertOrgAccess(ctx, input.organizationId);
        const advServices = await import("./advanced-services");
        return await advServices.getAlertRulesByOrganization(input.organizationId);
      }),

    create: protectedProcedure
      .input(z.object({
        organizationId: z.number(),
        name: z.string().min(1),
        description: z.string().optional(),
        conditions: z.array(z.object({
          field: z.string(),
          operator: z.enum(["equals", "greater_than", "less_than", "contains", "in"]),
          value: z.any(),
        })),
        logicalOperator: z.enum(["AND", "OR"]),
        enabled: z.boolean().default(true),
        actions: z.array(z.object({
          type: z.enum(["email", "slack", "webhook", "sms"]),
          target: z.string(),
        })),
      }))
      .mutation(async ({ input, ctx }) => {
        requireAlertsWrite(ctx);
        await assertOrgAccess(ctx, input.organizationId);
        const advServices = await import("./advanced-services");
        return await advServices.createAlertRule({
          ...input,
          createdBy: ctx.user.id,
        });
      }),

    delete: protectedProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input, ctx }) => {
        requireAlertsWrite(ctx);
        const advServices = await import("./advanced-services");
        const existing = await advServices.getAlertRuleById(input.id);
        if (!existing) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Alert rule not found" });
        }
        await assertOrgAccess(ctx, existing.organizationId);
        return await advServices.deleteAlertRule(input.id.toString());
      }),
  }),

  // ============ Threat Intelligence Router ============
  threatIntel: router({
    getByIp: protectedProcedure
      .input(z.object({ sourceIp: z.string() }))
      .query(async ({ input }) => {
        const advServices = await import("./advanced-services");
        return await advServices.getThreatIntelligenceByIp(input.sourceIp);
      }),

    getMaliciousIps: protectedProcedure
      .input(z.object({ limit: z.number().default(100) }).optional())
      .query(async ({ input }) => {
        const advServices = await import("./advanced-services");
        return await advServices.getMaliciousIps(input?.limit ?? 100);
      }),

    enrich: protectedProcedure
      .input(z.object({ sourceIp: z.string() }))
      .mutation(async ({ input, ctx }) => {
        requireOperator(ctx);
        const advServices = await import("./advanced-services");
        return await advServices.enrichThreatIntelligence(input.sourceIp);
      }),

    toggleWatchlist: protectedProcedure
      .input(z.object({ sourceIp: z.string().min(1), watched: z.boolean() }))
      .mutation(async ({ input, ctx }) => {
        requireOperator(ctx);
        const advServices = await import("./advanced-services");
        return await advServices.toggleThreatWatchlist(input.sourceIp, input.watched);
      }),
  }),

  // ============ Webhook Management Router ============
  webhooks: router({
    list: adminProcedure
      .input(z.object({ organizationId: z.number() }))
      .query(async ({ input }) => {
        const webhooksDb = await import("./webhooks-db");
        const list = await webhooksDb.listWebhooks(input.organizationId);
        return list.map(({ secret: _secret, ...safe }) => ({
          ...safe,
          secretConfigured: Boolean(_secret),
        }));
      }),

    register: adminProcedure
      .input(z.object({
        organizationId: z.number(),
        url: z.string().url(),
        secret: z.string().min(8),
        events: z.array(z.string()),
        retryPolicy: z.object({
          maxRetries: z.number().min(0).max(10),
          retryDelayMs: z.number().min(100).max(60000),
          backoffMultiplier: z.number().min(1).max(5),
        }),
      }))
      .mutation(async ({ input, ctx }) => {
        const webhooksDb = await import("./webhooks-db");
        const created = await webhooksDb.registerWebhook(
          input.organizationId,
          {
            url: input.url,
            secret: input.secret,
            events: input.events,
            isActive: true,
            retryPolicy: input.retryPolicy,
          },
          ctx.user.id
        );
        const { secret: _secret, ...safe } = created;
        return { ...safe, secretConfigured: Boolean(_secret) };
      }),

    delete: adminProcedure
      .input(z.object({ webhookId: z.string() }))
      .mutation(async ({ input }) => {
        const webhooksDb = await import("./webhooks-db");
        return await webhooksDb.deleteWebhook(input.webhookId);
      }),

    test: adminProcedure
      .input(z.object({ webhookId: z.string().min(1) }))
      .mutation(async ({ input }) => {
        const webhooksDb = await import("./webhooks-db");
        return await webhooksDb.testWebhook(input.webhookId);
      }),

    deliveries: adminProcedure
      .input(z.object({ webhookId: z.string().min(1), limit: z.number().min(1).max(100).default(25) }))
      .query(async ({ input }) => {
        const webhooksDb = await import("./webhooks-db");
        return await webhooksDb.getWebhookDeliveries(input.webhookId, input.limit);
      }),
  }),

  // ============ Team Management Router ============
  teams: router({
    list: protectedProcedure
      .input(z.object({ organizationId: z.number() }))
      .query(async ({ input, ctx }) => {
        await assertOrgAccess(ctx, input.organizationId);
        const teamsDb = await import("./teams-db");
        return await teamsDb.listTeams(input.organizationId);
      }),

    create: adminProcedure
      .input(z.object({
        organizationId: z.number(),
        name: z.string().min(1),
        description: z.string().max(500).optional(),
        permissions: z.array(z.string()).optional(),
      }))
      .mutation(async ({ input, ctx }) => {
        const teamsDb = await import("./teams-db");
        return await teamsDb.createTeam(
          input.organizationId,
          input.name,
          ctx.user.id,
          input.permissions,
          input.description
        );
      }),

    delete: adminProcedure
      .input(z.object({ teamId: z.string().min(1) }))
      .mutation(async ({ input }) => {
        const teamsDb = await import("./teams-db");
        return await teamsDb.deleteTeam(input.teamId);
      }),

    listMembers: protectedProcedure
      .input(z.object({ teamId: z.string().min(1) }))
      .query(async ({ input, ctx }) => {
        const teamsDb = await import("./teams-db");
        const team = await teamsDb.getTeam(input.teamId);
        if (!team) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Team not found" });
        }
        await assertOrgAccess(ctx, team.organizationId);
        return await teamsDb.getTeamMembers(input.teamId);
      }),

    addMember: adminProcedure
      .input(z.object({
        teamId: z.string(),
        userId: z.number(),
        role: z.enum(["member", "lead", "admin"]),
      }))
      .mutation(async ({ input }) => {
        const teamsDb = await import("./teams-db");
        return await teamsDb.addTeamMember(input.teamId, input.userId, input.role);
      }),

    removeMember: adminProcedure
      .input(z.object({ teamId: z.string(), userId: z.number() }))
      .mutation(async ({ input }) => {
        const teamsDb = await import("./teams-db");
        return await teamsDb.removeTeamMember(input.teamId, input.userId);
      }),
  }),

  // ============ Playbook Automation Router ============
  playbooksAutomation: router({
    create: protectedProcedure
      .input(z.object({
        organizationId: z.number().int().positive(),
        name: z.string().min(1).max(255),
        description: z.string().optional(),
        trigger: z.object({
          type: z.enum(["attack_detected", "alert_triggered", "threat_detected", "manual"]),
          conditions: z.array(z.object({
            field: z.string(),
            operator: z.string(),
            value: z.any(),
          })).optional(),
        }),
        actions: z.array(z.object({
          id: z.string().min(1),
          type: z.enum(["notification", "mitigation", "webhook", "slack", "pagerduty", "splunk", "jira", "servicenow"]),
          config: z.record(z.string(), z.any()),
          condition: z.string().optional(),
        })),
      }))
      .mutation(async ({ input, ctx }) => {
        requireOperator(ctx);
        await assertOrgAccess(ctx, input.organizationId);
        const playbookDb = await import("./playbook-engine-db");
        return await playbookDb.createPlaybook(
          input.organizationId,
          input.name,
          input.trigger,
          input.actions,
          ctx.user.id,
          input.description
        );
      }),

    get: protectedProcedure
      .input(z.object({ playbookId: z.string().min(1) }))
      .query(async ({ input, ctx }) => {
        const playbookDb = await import("./playbook-engine-db");
        const data = await playbookDb.getPlaybookAutomationByPlaybookId(input.playbookId);
        if (!data) return null;
        await assertOrgAccess(ctx, data.playbook.organizationId);
        return data;
      }),

    update: protectedProcedure
      .input(z.object({
        playbookId: z.string().min(1),
        name: z.string().min(1).max(255).optional(),
        description: z.string().max(1000).optional(),
        isActive: z.boolean().optional(),
        trigger: z.object({
          type: z.enum(["attack_detected", "alert_triggered", "threat_detected", "manual"]),
          conditions: z.array(z.object({
            field: z.string(),
            operator: z.string(),
            value: z.any(),
          })).optional(),
        }).optional(),
        actions: z.array(z.object({
          id: z.string().min(1),
          type: z.enum(["notification", "mitigation", "webhook", "slack", "pagerduty", "splunk", "jira", "servicenow"]),
          config: z.record(z.string(), z.any()),
          condition: z.string().optional(),
        })).optional(),
      }))
      .mutation(async ({ input, ctx }) => {
        requireOperator(ctx);
        const playbookDb = await import("./playbook-engine-db");
        const existing = await playbookDb.getPlaybook(input.playbookId);
        if (!existing) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Playbook not found" });
        }
        await assertOrgAccess(ctx, existing.organizationId);
        const { playbookId, ...updates } = input;
        return await playbookDb.updatePlaybookAutomation(playbookId, updates);
      }),

    delete: protectedProcedure
      .input(z.object({ playbookId: z.string().min(1) }))
      .mutation(async ({ input, ctx }) => {
        requireOperator(ctx);
        const playbookDb = await import("./playbook-engine-db");
        const existing = await playbookDb.getPlaybook(input.playbookId);
        if (!existing) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Playbook not found" });
        }
        await assertOrgAccess(ctx, existing.organizationId);
        return await playbookDb.deletePlaybook(input.playbookId);
      }),

    execute: protectedProcedure
      .input(z.object({
        playbookId: z.string(),
        triggeredBy: z.string(),
        eventData: z.record(z.string(), z.any()),
      }))
      .mutation(async ({ input, ctx }) => {
        requireOperator(ctx);
        const playbookDb = await import("./playbook-engine-db");
        const pb = await playbookDb.getPlaybook(input.playbookId);
        if (!pb) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Playbook not found" });
        }
        await assertOrgAccess(ctx, pb.organizationId);
        return await playbookDb.executePlaybook(
          input.playbookId,
          input.triggeredBy,
          input.eventData,
          ctx.user.id
        );
      }),

    getExecution: protectedProcedure
      .input(z.object({ executionId: z.string() }))
      .query(async ({ input, ctx }) => {
        const playbookDb = await import("./playbook-engine-db");
        const exec = await playbookDb.getExecution(input.executionId);
        if (!exec) return null;
        const advFeatures = await import("./advanced-features");
        const pb = await advFeatures.getPlaybookByNumericId(exec.playbookId);
        if (pb) await assertOrgAccess(ctx, pb.organizationId);
        return exec;
      }),

    history: protectedProcedure
      .input(z.object({ playbookId: z.number(), limit: z.number().min(1).max(100).default(20) }))
      .query(async ({ input, ctx }) => {
        const advFeatures = await import("./advanced-features");
        const pb = await advFeatures.getPlaybookByNumericId(input.playbookId);
        if (!pb) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Playbook not found" });
        }
        await assertOrgAccess(ctx, pb.organizationId);
        const playbookDb = await import("./playbook-engine-db");
        return await playbookDb.listExecutions(input.playbookId, input.limit);
      }),
  }),

  // ============ Notifications Router (WebSocket /api/ws for live stream) ============
  notifications: router({
    list: protectedProcedure
      .input(z.object({ organizationId: z.number(), limit: z.number().default(50) }).optional())
      .query(async ({ input, ctx }) => {
        const orgId = input?.organizationId ?? ctx.user.organizationId ?? 1;
        await assertOrgAccess(ctx, orgId);
        const advServices = await import("./advanced-services");
        return await advServices.getUserNotifications(ctx.user.id, orgId, input?.limit ?? 50);
      }),

    unread: protectedProcedure
      .input(z.object({ organizationId: z.number() }).optional())
      .query(async ({ input, ctx }) => {
        const orgId = input?.organizationId ?? ctx.user.organizationId ?? 1;
        await assertOrgAccess(ctx, orgId);
        const advServices = await import("./advanced-services");
        return await advServices.getUnreadNotifications(ctx.user.id, orgId);
      }),

    markAsRead: protectedProcedure
      .input(z.object({ notificationId: z.string() }))
      .mutation(async ({ input, ctx }) => {
        const owner = await db.getNotificationOwner(input.notificationId);
        if (!owner) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Notification not found" });
        }
        if (owner.userId !== ctx.user.id && ctx.user.role !== "admin") {
          throw new TRPCError({ code: "FORBIDDEN", message: "Not permitted to modify this notification" });
        }
        const advServices = await import("./advanced-services");
        return await advServices.markNotificationAsRead(input.notificationId);
      }),

    markAllAsRead: protectedProcedure
      .input(z.object({ organizationId: z.number() }))
      .mutation(async ({ input, ctx }) => {
        await assertOrgAccess(ctx, input.organizationId);
        const advServices = await import("./advanced-services");
        return await advServices.markAllNotificationsAsRead(ctx.user.id, input.organizationId);
      }),
  }),
});

export type AppRouter = typeof appRouter;
