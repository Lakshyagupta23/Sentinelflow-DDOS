import { eq, desc, and, gte, lte, sql } from "drizzle-orm";
import { drizzle, type MySql2Database } from "drizzle-orm/mysql2";
import mysql from "mysql2/promise";
import { InsertUser, users, attacks, trafficMetrics, alerts, mitigationRules, alertConfigs, auditLogsExtended, topAttackVectors, systemSettings, organizationMembers, notifications } from "../drizzle/schema";
import { ENV } from './_core/env';

let _db: (MySql2Database<Record<string, unknown>> & { $client: mysql.Pool }) | null = null;

// Lazily create the drizzle instance so local tooling can run without a DB.
export async function getDb() {
  if (!_db) {
    console.log("[Database] Checking connection, DATABASE_URL present:", !!process.env.DATABASE_URL);
  }
  if (!_db && process.env.DATABASE_URL) {
    try {
      const url = process.env.DATABASE_URL;
      const parsed = new URL(url);
      const useSsl = url.includes("ssl=") || url.includes("tidbcloud");
      parsed.searchParams.delete("ssl");
      parsed.searchParams.delete("sslmode");

      const pool = mysql.createPool({
        uri: parsed.toString(),
        ssl: useSsl ? { rejectUnauthorized: true } : undefined,
        waitForConnections: true,
        connectionLimit: 10,
        queueLimit: 0,
      });

      _db = drizzle(pool);
    } catch (error) {
      console.warn("[Database] Failed to connect:", error);
      _db = null;
    }
  }
  return _db;
}

export async function upsertUser(user: InsertUser): Promise<void> {
  if (!user.openId) {
    throw new Error("User openId is required for upsert");
  }

  const db = await getDb();
  if (!db) {
    console.warn("[Database] Cannot upsert user: database not available");
    return;
  }

  try {
    const values: InsertUser = {
      openId: user.openId,
    };
    const updateSet: Record<string, unknown> = {};

    const textFields = ["name", "email", "passwordHash", "loginMethod"] as const;
    type TextField = (typeof textFields)[number];

    const assignNullable = (field: TextField) => {
      const value = user[field];
      if (value === undefined) return;
      const normalized = value ?? null;
      values[field] = normalized;
      updateSet[field] = normalized;
    };

    textFields.forEach(assignNullable);

    if (user.lastSignedIn !== undefined) {
      values.lastSignedIn = user.lastSignedIn;
      updateSet.lastSignedIn = user.lastSignedIn;
    }
    if (user.role !== undefined) {
      values.role = user.role;
      updateSet.role = user.role;
    } else if (user.openId === ENV.ownerOpenId) {
      values.role = 'admin';
      updateSet.role = 'admin';
    }

    if (!values.lastSignedIn) {
      values.lastSignedIn = new Date();
    }

    if (Object.keys(updateSet).length === 0) {
      updateSet.lastSignedIn = new Date();
    }

    await db.insert(users).values(values).onDuplicateKeyUpdate({
      set: updateSet,
    });
  } catch (error) {
    console.error("[Database] Failed to upsert user:", error);
    throw error;
  }
}

export async function getUserByOpenId(openId: string) {
  const db = await getDb();
  if (!db) {
    console.warn("[Database] Cannot get user: database not available");
    return undefined;
  }

  const result = await db.select().from(users).where(eq(users.openId, openId)).limit(1);

  return result.length > 0 ? result[0] : undefined;
}

export async function getUserByEmail(email: string) {
  const db = await getDb();
  if (!db) {
    console.warn("[Database] Cannot get user by email: database not available");
    return undefined;
  }

  const result = await db.select().from(users).where(eq(users.email, email.toLowerCase())).limit(1);

  return result.length > 0 ? result[0] : undefined;
}

// ============ Attack Queries ============

export async function getRecentAttacks(limit: number = 10) {
  const db = await getDb();
  if (!db) return [];
  
  return await db
    .select()
    .from(attacks)
    .orderBy(desc(attacks.startTime))
    .limit(limit);
}

export async function getOngoingAttacks() {
  const db = await getDb();
  if (!db) return [];
  
  return await db
    .select()
    .from(attacks)
    .where(eq(attacks.status, "ongoing"))
    .orderBy(desc(attacks.startTime));
}

export async function getAttackById(attackId: string) {
  const db = await getDb();
  if (!db) return null;
  
  const result = await db
    .select()
    .from(attacks)
    .where(eq(attacks.attackId, attackId))
    .limit(1);
  
  return result.length > 0 ? result[0] : null;
}

export async function createAttack(attack: typeof attacks.$inferInsert) {
  const db = await getDb();
  if (!db) return null;
  
  const result = await db.insert(attacks).values(attack);
  return result;
}

export async function updateAttackStatus(attackId: string, status: "ongoing" | "mitigated" | "resolved") {
  const db = await getDb();
  if (!db) return null;
  
  return await db
    .update(attacks)
    .set({ status, updatedAt: new Date() })
    .where(eq(attacks.attackId, attackId));
}

// ============ Traffic Metrics Queries ============

export async function getRecentTrafficMetrics(limit: number = 60) {
  const db = await getDb();
  if (!db) return [];
  
  return await db
    .select()
    .from(trafficMetrics)
    .orderBy(desc(trafficMetrics.timestamp))
    .limit(limit);
}

export async function getTrafficMetricsInRange(startTime: Date, endTime: Date) {
  const db = await getDb();
  if (!db) return [];
  
  return await db
    .select()
    .from(trafficMetrics)
    .where(and(
      gte(trafficMetrics.timestamp, startTime),
      lte(trafficMetrics.timestamp, endTime)
    ))
    .orderBy(trafficMetrics.timestamp);
}

export async function createTrafficMetric(metric: typeof trafficMetrics.$inferInsert) {
  const db = await getDb();
  if (!db) return null;
  
  return await db.insert(trafficMetrics).values(metric);
}

// ============ Alert Queries ============

export async function getRecentAlerts(limit: number = 20) {
  const db = await getDb();
  if (!db) return [];
  
  return await db
    .select()
    .from(alerts)
    .orderBy(desc(alerts.createdAt))
    .limit(limit);
}

export async function getUnreadAlerts() {
  const db = await getDb();
  if (!db) return [];
  
  return await db
    .select()
    .from(alerts)
    .where(eq(alerts.isRead, false))
    .orderBy(desc(alerts.createdAt));
}

export async function createAlert(alert: typeof alerts.$inferInsert) {
  const db = await getDb();
  if (!db) return null;
  
  return await db.insert(alerts).values(alert);
}

export async function markAlertAsRead(alertId: number) {
  const db = await getDb();
  if (!db) return null;
  
  return await db
    .update(alerts)
    .set({ isRead: true, updatedAt: new Date() })
    .where(eq(alerts.id, alertId));
}

// ============ Mitigation Rules Queries ============

export async function getAllMitigationRules() {
  const db = await getDb();
  if (!db) return [];
  
  return await db
    .select()
    .from(mitigationRules)
    .orderBy(desc(mitigationRules.createdAt));
}

export async function getActiveMitigationRules() {
  const db = await getDb();
  if (!db) return [];
  
  return await db
    .select()
    .from(mitigationRules)
    .where(eq(mitigationRules.isActive, true));
}

export async function createMitigationRule(rule: typeof mitigationRules.$inferInsert) {
  const db = await getDb();
  if (!db) return null;
  
  const res = await db.insert(mitigationRules).values(rule);
  invalidateIngressRulesCache();
  return res;
}

export async function toggleMitigationRule(ruleId: string, isActive: boolean) {
  const db = await getDb();
  if (!db) return null;
  
  const res = await db
    .update(mitigationRules)
    .set({ isActive, updatedAt: new Date() })
    .where(eq(mitigationRules.ruleId, ruleId));
  invalidateIngressRulesCache();
  return res;
}

export async function deleteMitigationRule(ruleId: string) {
  const db = await getDb();
  if (!db) return null;

  const res = await db
    .delete(mitigationRules)
    .where(eq(mitigationRules.ruleId, ruleId));
  invalidateIngressRulesCache();
  return res;
}

let _ingressRulesCache: { rules: Array<typeof mitigationRules.$inferSelect>; expiresAt: number } | null = null;

export function invalidateIngressRulesCache() {
  _ingressRulesCache = null;
}

export async function getCachedActiveIngressRules() {
  if (_ingressRulesCache && Date.now() < _ingressRulesCache.expiresAt) {
    return _ingressRulesCache.rules;
  }
  const rules = await getActiveMitigationRules();
  _ingressRulesCache = { rules, expiresAt: Date.now() + 10_000 };
  return rules;
}

// ============ Alert Config Queries ============

export async function getUserAlertConfigs(userId: number) {
  const db = await getDb();
  if (!db) return [];
  
  return await db
    .select()
    .from(alertConfigs)
    .where(eq(alertConfigs.userId, userId));
}

export async function createAlertConfig(config: typeof alertConfigs.$inferInsert) {
  const db = await getDb();
  if (!db) return null;
  
  return await db.insert(alertConfigs).values(config);
}

export async function toggleAlertConfig(configId: number, userId: number, isAdmin: boolean, isEnabled: boolean) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const existing = await db.select().from(alertConfigs).where(eq(alertConfigs.id, configId)).limit(1);
  if (!existing[0]) return null;
  if (existing[0].userId !== userId && !isAdmin) {
    throw new Error("FORBIDDEN");
  }
  await db
    .update(alertConfigs)
    .set({ isEnabled, updatedAt: new Date() })
    .where(eq(alertConfigs.id, configId));
  return { id: configId, isEnabled };
}

export async function deleteAlertConfig(configId: number, userId: number, isAdmin: boolean) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const existing = await db.select().from(alertConfigs).where(eq(alertConfigs.id, configId)).limit(1);
  if (!existing[0]) return null;
  if (existing[0].userId !== userId && !isAdmin) {
    throw new Error("FORBIDDEN");
  }
  await db.delete(alertConfigs).where(eq(alertConfigs.id, configId));
  return { success: true, id: configId };
}

// ============ Audit Log Queries ============

export async function getRecentAuditLogs(limit: number = 50) {
  const db = await getDb();
  if (!db) return [];
  
  return await db
    .select()
    .from(auditLogsExtended)
    .orderBy(desc(auditLogsExtended.createdAt))
    .limit(limit);
}

export async function createAuditLog(log: typeof auditLogsExtended.$inferInsert) {
  const db = await getDb();
  if (!db) return null;
  
  return await db.insert(auditLogsExtended).values(log);
}

// ============ Top Attack Vectors Queries ============

export async function getTopAttackVectors(vectorType: string, limit: number = 10) {
  const db = await getDb();
  if (!db) return [];
  
  return await db
    .select()
    .from(topAttackVectors)
    .where(eq(topAttackVectors.vectorType, vectorType as any))
    .orderBy(desc(topAttackVectors.count))
    .limit(limit);
}

export async function createTopAttackVector(vector: typeof topAttackVectors.$inferInsert) {
  const db = await getDb();
  if (!db) return null;
  
  return await db.insert(topAttackVectors).values(vector);
}

// ============ Statistics Queries ============

export async function getAttackStatistics(days: number = 30) {
  const db = await getDb();
  if (!db) return { total: 0, byType: {}, bySeverity: {} };
  
  const startDate = new Date();
  startDate.setDate(startDate.getDate() - days);
  
  const results = await db
    .select({
      type: attacks.type,
      severity: attacks.severity,
      count: sql<number>`COUNT(*)`
    })
    .from(attacks)
    .where(gte(attacks.startTime, startDate))
    .groupBy(attacks.type, attacks.severity);
  
  return results;
}

// ============ User Management Queries (Admin) ============

export async function listUsersSafe() {
  const db = await getDb();
  if (!db) return [];

  return await db
    .select({
      id: users.id,
      openId: users.openId,
      organizationId: users.organizationId,
      name: users.name,
      email: users.email,
      loginMethod: users.loginMethod,
      role: users.role,
      createdAt: users.createdAt,
      lastSignedIn: users.lastSignedIn,
    })
    .from(users)
    .orderBy(desc(users.createdAt));
}

export async function updateUserRole(
  userId: number,
  role: "user" | "admin" | "security_analyst" | "devops_sre" | "it_manager"
) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db
    .update(users)
    .set({ role, updatedAt: new Date() })
    .where(eq(users.id, userId));
  return { userId, role };
}

export async function deleteUserById(userId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.delete(users).where(eq(users.id, userId));
  return { success: true };
}

export async function userBelongsToOrganization(userId: number, organizationId: number): Promise<boolean> {
  const db = await getDb();
  if (!db) return false;
  const rows = await db
    .select({ id: organizationMembers.id })
    .from(organizationMembers)
    .where(and(eq(organizationMembers.userId, userId), eq(organizationMembers.organizationId, organizationId)))
    .limit(1);
  if (rows.length > 0) return true;
  const userRows = await db
    .select({ organizationId: users.organizationId })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return userRows[0]?.organizationId === organizationId;
}

export async function getNotificationOwner(notificationId: string): Promise<{ userId: number } | null> {
  const db = await getDb();
  if (!db) return null;
  const rows = await db
    .select({ userId: notifications.userId })
    .from(notifications)
    .where(eq(notifications.notificationId, notificationId))
    .limit(1);
  return rows[0] ?? null;
}

// ============ System Settings Queries ============

const DEFAULT_SYSTEM_SETTINGS = {
  platformName: "SentinelFlow",
  maintenanceMode: false,
  enableAutoBackup: false,
  backupFrequency: "daily",
  enableEmailAlerts: false,
  enableSlackAlerts: false,
  enableWebhookAlerts: true,
  alertRetentionDays: 90,
  sessionTimeoutMinutes: 1440,
  enableMFA: false,
  passwordMinLength: 8,
  enforcePasswordHistory: false,
  maxConnections: 10,
  queryTimeoutSeconds: 30,
  enableQueryLogging: false,
  rateLimit: 1000,
  rateLimitWindow: "hour",
  enableApiLogging: true,
};

export async function getSystemSettingsMap() {
  const db = await getDb();
  if (!db) return { ...DEFAULT_SYSTEM_SETTINGS };
  try {
    const rows = await db.select().from(systemSettings);
    const merged: Record<string, any> = { ...DEFAULT_SYSTEM_SETTINGS };
    for (const r of rows) {
      if (r.value && typeof r.value === "object") {
        Object.assign(merged, r.value);
      }
    }
    return merged;
  } catch {
    // Graceful fallback before migration 0005 is applied.
    return { ...DEFAULT_SYSTEM_SETTINGS };
  }
}

let _settingsCache: { data: Record<string, any>; expiresAt: number } | null = null;

export function invalidateSystemSettingsCache() {
  _settingsCache = null;
}

export async function getCachedSystemSettings(): Promise<Record<string, any>> {
  if (_settingsCache && Date.now() < _settingsCache.expiresAt) {
    return _settingsCache.data;
  }
  const data = await getSystemSettingsMap();
  _settingsCache = { data, expiresAt: Date.now() + 10_000 };
  return data;
}

export async function upsertSystemSettings(values: Record<string, any>, updatedBy: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const next = { ...DEFAULT_SYSTEM_SETTINGS, ...values };
  await db
    .insert(systemSettings)
    .values({ key: "platform_config", value: next, updatedBy })
    .onDuplicateKeyUpdate({ set: { value: next, updatedBy, updatedAt: new Date() } });
  invalidateSystemSettingsCache();
  return next;
}

// ============ Real SQL Analytics Summary ============

export async function getAnalyticsSummary(days: number = 30) {
  const db = await getDb();
  if (!db) {
    return {
      totalAttacks: 0,
      mitigatedAttacks: 0,
      ongoingAttacks: 0,
      mitigationRate: 0,
      activeRules: 0,
      avgDurationSec: 0,
      peakTrafficGbps: 0,
      timeSeries: [] as Array<{ date: string; attacks: number; mitigated: number; resolved: number }>,
      byType: [] as Array<{ name: string; count: number; value: number }>,
      byRuleType: [] as Array<{ name: string; count: number }>,
    };
  }

  const startDate = new Date();
  startDate.setDate(startDate.getDate() - days);

  const [attackRows, ruleRows] = await Promise.all([
    db.select().from(attacks).where(gte(attacks.startTime, startDate)),
    db.select().from(mitigationRules).where(eq(mitigationRules.isActive, true)),
  ]);

  const totalAttacks = attackRows.length;
  const mitigatedAttacks = attackRows.filter((a) => a.status === "mitigated" || a.status === "resolved").length;
  const ongoingAttacks = attackRows.filter((a) => a.status === "ongoing").length;
  const mitigationRate = totalAttacks > 0 ? Number(((mitigatedAttacks / totalAttacks) * 100).toFixed(2)) : 0;

  const durations = attackRows.map((a) => a.duration ?? 0).filter((d) => d > 0);
  const avgDurationSec = durations.length > 0 ? Math.round(durations.reduce((s, d) => s + d, 0) / durations.length) : 0;
  const peakTrafficGbps = attackRows.reduce((max, a) => Math.max(max, Number(a.peakTraffic ?? 0)), 0);

  const dayMap = new Map<string, { date: string; attacks: number; mitigated: number; resolved: number }>();
  for (const a of attackRows) {
    const d = new Date(a.startTime).toISOString().slice(0, 10);
    const entry = dayMap.get(d) || { date: d, attacks: 0, mitigated: 0, resolved: 0 };
    entry.attacks += 1;
    if (a.status === "mitigated") entry.mitigated += 1;
    if (a.status === "resolved") entry.resolved += 1;
    dayMap.set(d, entry);
  }
  const timeSeries = Array.from(dayMap.values()).sort((a, b) => a.date.localeCompare(b.date));

  const typeCounts = new Map<string, number>();
  for (const a of attackRows) {
    typeCounts.set(a.type, (typeCounts.get(a.type) || 0) + 1);
  }
  const byType = Array.from(typeCounts.entries()).map(([name, count]) => ({
    name,
    count,
    value: totalAttacks > 0 ? Number(((count / totalAttacks) * 100).toFixed(1)) : 0,
  }));

  const ruleCounts = new Map<string, number>();
  for (const r of ruleRows) {
    ruleCounts.set(r.type, (ruleCounts.get(r.type) || 0) + 1);
  }
  const byRuleType = Array.from(ruleCounts.entries()).map(([name, count]) => ({ name, count }));

  return {
    totalAttacks,
    mitigatedAttacks,
    ongoingAttacks,
    mitigationRate,
    activeRules: ruleRows.length,
    avgDurationSec,
    peakTrafficGbps: Number(peakTrafficGbps.toFixed(2)),
    timeSeries,
    byType,
    byRuleType,
  };
}

let _publicStatusCache: { data: any; expiresAt: number } | null = null;

export async function getPublicPlatformStatus() {
  if (_publicStatusCache && Date.now() < _publicStatusCache.expiresAt) {
    return _publicStatusCache.data;
  }

  const db = await getDb();
  let dbConnected = false;
  let attackCount = 0;
  let activeRuleCount = 0;
  let metricCount = 0;
  if (db) {
    try {
      const [[a], [r], [m]] = await Promise.all([
        db.select({ c: sql<number>`COUNT(*)` }).from(attacks),
        db.select({ c: sql<number>`COUNT(*)` }).from(mitigationRules).where(eq(mitigationRules.isActive, true)),
        db.select({ c: sql<number>`COUNT(*)` }).from(trafficMetrics),
      ]);
      dbConnected = true;
      attackCount = Number(a?.c ?? 0);
      activeRuleCount = Number(r?.c ?? 0);
      metricCount = Number(m?.c ?? 0);
    } catch {
      dbConnected = false;
    }
  }

  let mlStatus: "healthy" | "degraded" | "offline" = "offline";
  let mlModelLoaded = false;
  try {
    const res = await fetch(`${ENV.mlServiceUrl.replace(/\/$/, "")}/health`, {
      signal: AbortSignal.timeout(3000),
    });
    if (res.ok) {
      const body = (await res.json()) as { status?: string; model_loaded?: boolean };
      mlModelLoaded = Boolean(body.model_loaded);
      mlStatus = body.status === "healthy" && mlModelLoaded ? "healthy" : "degraded";
    }
  } catch {
    mlStatus = "offline";
  }

  const { getHealthChecker } = await import("./monitoring/health");
  const health = getHealthChecker().getHealthStatus();

  const data = {
    dbConnected,
    mlStatus,
    mlModelLoaded,
    simulatorEnabled: process.env.ENABLE_TRAFFIC_SIMULATOR === "true",
    attackCount,
    activeRuleCount,
    metricCount,
    uptimeSec: health.uptime,
    memoryUsagePct: health.checks.system.memoryUsage,
    apiAvgLatencyMs: health.checks.api.avgLatency,
    apiErrorRate: health.checks.api.errorRate,
    wsConnections: health.checks.websocket.activeConnections,
  };
  _publicStatusCache = { data, expiresAt: Date.now() + 15_000 };
  return data;
}
