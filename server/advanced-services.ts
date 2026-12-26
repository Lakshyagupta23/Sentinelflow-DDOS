import { eq, and, or, desc } from "drizzle-orm";
import { getDb } from "./db";
import { alertRules, threatIntelligence, notifications } from "../drizzle/schema";
import { nanoid } from "nanoid";

// ============ Alert Rules Management ============

export async function createAlertRule(input: {
  organizationId: number;
  name: string;
  description?: string;
  conditions: Array<{
    field: string;
    operator: "equals" | "greater_than" | "less_than" | "contains" | "in";
    value: any;
  }>;
  logicalOperator: "AND" | "OR";
  actions: Array<{
    type: "email" | "slack" | "webhook" | "sms";
    target: string;
  }>;
  createdBy: number;
}) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const ruleId = `rule_${nanoid(12)}`;
  await db.insert(alertRules).values({
    ruleId,
    organizationId: input.organizationId,
    name: input.name,
    description: input.description,
    conditions: input.conditions as any,
    logicalOperator: input.logicalOperator,
    actions: input.actions as any,
    createdBy: input.createdBy,
    isActive: true,
  });

  return { ruleId, ...input };
}

export async function getAlertRulesByOrganization(organizationId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return await db
    .select()
    .from(alertRules)
    .where(eq(alertRules.organizationId, organizationId));
}

export async function updateAlertRule(ruleId: string, updates: Partial<typeof alertRules.$inferInsert>) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db.update(alertRules).set(updates).where(eq(alertRules.ruleId, ruleId));
  return { ruleId, ...updates };
}

export async function getAlertRuleById(id: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const result = await db
    .select()
    .from(alertRules)
    .where(eq(alertRules.id, id))
    .limit(1);

  return result[0];
}

export async function deleteAlertRule(ruleId: string) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  if (/^\d+$/.test(ruleId)) {
    await db.delete(alertRules).where(eq(alertRules.id, Number(ruleId)));
  } else {
    await db.delete(alertRules).where(eq(alertRules.ruleId, ruleId));
  }
  return { success: true };
}

export async function evaluateAlertRule(
  rule: typeof alertRules.$inferSelect,
  attackData: Record<string, any>
): Promise<boolean> {
  const conditions = rule.conditions as Array<{
    field: string;
    operator: string;
    value: any;
  }>;

  const results = conditions.map((condition) => {
    const fieldValue = attackData[condition.field];

    switch (condition.operator) {
      case "equals":
        return fieldValue === condition.value;
      case "greater_than": {
        const left = Number(fieldValue);
        const right = Number(condition.value);
        return Number.isFinite(left) && Number.isFinite(right) && left > right;
      }
      case "less_than": {
        const left = Number(fieldValue);
        const right = Number(condition.value);
        return Number.isFinite(left) && Number.isFinite(right) && left < right;
      }
      case "contains":
        return fieldValue != null && String(fieldValue).includes(String(condition.value));
      case "in":
        return Array.isArray(condition.value) && condition.value.includes(fieldValue);
      default:
        return false;
    }
  });

  if (rule.logicalOperator === "AND") {
    return results.every((r) => r);
  } else {
    return results.some((r) => r);
  }
}

// ============ Threat Intelligence Management ============

export async function createThreatIntelligence(input: {
  sourceIp: string;
  reputation: "malicious" | "suspicious" | "clean";
  threatLevel: "critical" | "high" | "medium" | "low";
  threatType?: string;
  threatActor?: string;
  knownBotnets?: string[];
  vulnerabilities?: string[];
  source?: string;
  metadata?: Record<string, any>;
}) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const threatId = `threat_${nanoid(12)}`;
  await db.insert(threatIntelligence).values({
    threatId,
    sourceIp: input.sourceIp,
    reputation: input.reputation,
    threatLevel: input.threatLevel,
    threatType: input.threatType,
    threatActor: input.threatActor,
    knownBotnets: input.knownBotnets as any,
    vulnerabilities: input.vulnerabilities as any,
    source: input.source,
    metadata: input.metadata as any,
    lastSeen: new Date(),
  });

  return { threatId, ...input };
}

export async function getThreatIntelligenceByIp(sourceIp: string) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  // Check database cache first
  const result = await db
    .select()
    .from(threatIntelligence)
    .where(eq(threatIntelligence.sourceIp, sourceIp))
    .limit(1);

  if (result.length > 0) {
    return result[0];
  }

  // Query external APIs if not cached
  try {
    const { enrichThreatIntelligence: enrichExternal } = await import("./external-threat-intel");
    const enriched = await enrichExternal(sourceIp);
    const sources = enriched.sources ?? [];
    const hasRealSource = sources.length > 0 && !sources.every((s) => s === "unconfigured" || s === "fallback");

    // Do not persist unverified/unconfigured results into the real threat_intelligence table.
    if (!hasRealSource) {
      return {
        threatId: `threat_${nanoid(10)}`,
        sourceIp: enriched.ip || sourceIp,
        reputation: "clean" as const,
        threatLevel: "low" as const,
        threatType: null,
        threatActor: null,
        knownBotnets: [],
        source: "unconfigured",
        lastSeen: new Date(),
      };
    }

    const threatId = `threat_${nanoid(10)}`;
    await db.insert(threatIntelligence).values({
      threatId,
      sourceIp: enriched.ip,
      reputation: enriched.reputation,
      threatLevel: enriched.threatLevel,
      threatType: enriched.threatType,
      threatActor: enriched.threatActor,
      knownBotnets: enriched.knownBotnets as any,
      source: sources.join(", "),
      metadata: { sources } as any,
      lastSeen: new Date(),
    });

    return {
      ...enriched,
      threatId,
      sourceIp: enriched.ip,
      source: sources.join(", "),
      lastSeen: new Date(),
    } as any;
  } catch (error) {
    console.error("Error enriching threat intelligence:", error);
    return {
      threatId: `threat_${nanoid(10)}`,
      sourceIp,
      reputation: "clean" as const,
      threatLevel: "low" as const,
      source: "unavailable",
      lastSeen: new Date(),
    };
  }
}

export async function getMaliciousIps(limit = 100) {
  const safeLimit = Math.min(Math.max(1, limit), 200);
  const db = await getDb();
  if (!db) return [];

  // Read persisted threat_intelligence rows without burning external API quotas on every page load.
  // Users trigger live AbuseIPDB/OTX/Shodan lookups explicitly via lookup/enrich endpoints.
  try {
    return await db
      .select()
      .from(threatIntelligence)
      .orderBy(desc(threatIntelligence.lastSeen))
      .limit(safeLimit);
  } catch {
    // Graceful fallback before migration 0006 adds the `watched` column.
    const rows = await db
      .select({
        id: threatIntelligence.id,
        threatId: threatIntelligence.threatId,
        sourceIp: threatIntelligence.sourceIp,
        reputation: threatIntelligence.reputation,
        threatLevel: threatIntelligence.threatLevel,
        threatType: threatIntelligence.threatType,
        threatActor: threatIntelligence.threatActor,
        knownBotnets: threatIntelligence.knownBotnets,
        vulnerabilities: threatIntelligence.vulnerabilities,
        lastSeen: threatIntelligence.lastSeen,
        source: threatIntelligence.source,
        metadata: threatIntelligence.metadata,
        createdAt: threatIntelligence.createdAt,
        updatedAt: threatIntelligence.updatedAt,
      })
      .from(threatIntelligence)
      .orderBy(desc(threatIntelligence.lastSeen))
      .limit(safeLimit);
    return rows.map((r) => ({ ...r, watched: false }));
  }
}

export async function toggleThreatWatchlist(sourceIp: string, watched: boolean) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const existing = await db
    .select({ id: threatIntelligence.id })
    .from(threatIntelligence)
    .where(eq(threatIntelligence.sourceIp, sourceIp))
    .limit(1);

  if (!existing.length) {
    throw new Error("Threat record not found for this IP");
  }

  await db
    .update(threatIntelligence)
    .set({ watched, updatedAt: new Date() })
    .where(eq(threatIntelligence.id, existing[0].id));

  return { sourceIp, watched };
}

export async function updateThreatIntelligence(threatId: string, lastSeen: Date) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db
    .update(threatIntelligence)
    .set({ lastSeen })
    .where(eq(threatIntelligence.threatId, threatId));

  return { threatId, lastSeen };
}

// ============ Notifications Management ============

export async function createNotification(input: {
  userId: number;
  organizationId: number;
  type: "attack_detected" | "alert_triggered" | "playbook_executed" | "threat_detected";
  title: string;
  message: string;
  severity: "low" | "medium" | "high" | "critical";
  relatedAttackId?: string;
}) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const notificationId = `notif_${nanoid(12)}`;
  await db.insert(notifications).values({
    notificationId,
    userId: input.userId,
    organizationId: input.organizationId,
    type: input.type,
    title: input.title,
    message: input.message,
    severity: input.severity,
    relatedAttackId: input.relatedAttackId,
    isRead: false,
  });

  return { notificationId, ...input };
}

export async function getUserNotifications(userId: number, organizationId: number, limit = 50) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return await db
    .select()
    .from(notifications)
    .where(
      and(
        eq(notifications.userId, userId),
        eq(notifications.organizationId, organizationId)
      )
    )
    .orderBy(desc(notifications.createdAt))
    .limit(limit);
}

export async function getUnreadNotifications(userId: number, organizationId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  return await db
    .select()
    .from(notifications)
    .where(
      and(
        eq(notifications.userId, userId),
        eq(notifications.organizationId, organizationId),
        eq(notifications.isRead, false)
      )
    );
}

export async function markNotificationAsRead(notificationId: string) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db
    .update(notifications)
    .set({ isRead: true, readAt: new Date() })
    .where(eq(notifications.notificationId, notificationId));

  return { notificationId, isRead: true };
}

export async function markAllNotificationsAsRead(userId: number, organizationId: number) {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await db
    .update(notifications)
    .set({ isRead: true, readAt: new Date() })
    .where(
      and(
        eq(notifications.userId, userId),
        eq(notifications.organizationId, organizationId),
        eq(notifications.isRead, false)
      )
    );

  return { success: true };
}

// ============ Threat Intelligence API Integration ============

export async function enrichThreatIntelligence(sourceIp: string) {
  const { enrichThreatIntelligence: enrichFromFeeds } = await import("./external-threat-intel");
  const live = await enrichFromFeeds(sourceIp);
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const existingRows = await db
    .select({ id: threatIntelligence.id, threatId: threatIntelligence.threatId })
    .from(threatIntelligence)
    .where(eq(threatIntelligence.sourceIp, sourceIp))
    .limit(1);
  const existing = existingRows[0];

  // Return honest "unconfigured" state without fabricating fake "clean" rows when no feed API keys exist.
  if (live.sources.length === 1 && live.sources[0] === "unconfigured") {
    return (
      (existing
        ? {
            ...existing,
            sourceIp,
            reputation: "clean" as const,
            threatLevel: "low" as const,
            source: "unconfigured",
            configured: false,
            lastSeen: new Date(),
          }
        : null) || {
        threatId: null,
        sourceIp,
        reputation: "clean" as const,
        threatLevel: "low" as const,
        source: "unconfigured",
        configured: false,
        message: "Configure ALIENVAULT_OTX_API_KEY, SHODAN_API_KEY, or ABUSEIPDB_API_KEY for live threat enrichment.",
        lastSeen: new Date(),
      }
    );
  }

  const now = new Date();
  if (existing) {
    await db
      .update(threatIntelligence)
      .set({
        reputation: live.reputation,
        threatLevel: live.threatLevel,
        threatType: live.threatType ?? null,
        threatActor: live.threatActor ?? null,
        knownBotnets: live.knownBotnets as any,
        source: live.sources.join(", "),
        metadata: { sources: live.sources, lastChecked: live.lastSeen } as any,
        lastSeen: now,
        updatedAt: now,
      })
      .where(eq(threatIntelligence.id, existing.id));

    return {
      ...existing,
      sourceIp: live.ip,
      reputation: live.reputation,
      threatLevel: live.threatLevel,
      threatType: live.threatType ?? null,
      threatActor: live.threatActor ?? null,
      knownBotnets: live.knownBotnets,
      source: live.sources.join(", "),
      metadata: { sources: live.sources, lastChecked: live.lastSeen },
      lastSeen: now,
    };
  }

  return await createThreatIntelligence({
    sourceIp: live.ip,
    reputation: live.reputation,
    threatLevel: live.threatLevel,
    threatType: live.threatType ?? undefined,
    threatActor: live.threatActor ?? undefined,
    knownBotnets: live.knownBotnets,
    source: live.sources.join(", "),
    metadata: { sources: live.sources, lastChecked: live.lastSeen },
  });
}
