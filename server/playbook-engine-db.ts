import { getDb } from "./db";
import {
  playbooks,
  playbookAutomations,
  playbookExecutions,
  notifications,
  mitigationRules,
} from "../drizzle/schema";
import { desc, eq } from "drizzle-orm";
import crypto from "crypto";
import { safeOutboundFetch } from "./_core/urlSafety";
import { integrationManager, type IntegrationProvider } from "./integrations/manager";
import { realtimeServer } from "./websocket";

export interface PlaybookRecord {
  id: number;
  playbookId: string;
  organizationId: number;
  name: string;
  description?: string;
  isActive: boolean;
  createdBy: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface PlaybookAutomationRecord {
  id: number;
  playbookId: number;
  trigger: {
    type: "attack_detected" | "alert_triggered" | "threat_detected" | "manual";
    conditions?: Array<{
      field: string;
      operator: string;
      value: any;
    }>;
  };
  actions: Array<{
    id: string;
    type: "notification" | "mitigation" | "webhook" | "slack" | "pagerduty" | "splunk" | "jira" | "servicenow";
    config: Record<string, any>;
    condition?: string;
  }>;
  createdAt: Date;
  updatedAt: Date;
}

export interface PlaybookActionLog {
  actionId: string;
  type: string;
  status: "success" | "skipped" | "failed";
  message: string;
  timestamp: string;
}

export interface PlaybookExecutionRecord {
  id: string;
  playbookId: number;
  triggeredBy: string;
  eventData: Record<string, any>;
  status: "completed" | "partial" | "skipped" | "failed";
  executionLog: PlaybookActionLog[];
  createdAt: Date;
  updatedAt: Date;
}

export async function createPlaybook(
  organizationId: number,
  name: string,
  trigger: PlaybookAutomationRecord["trigger"],
  actions: PlaybookAutomationRecord["actions"],
  createdBy: number,
  description?: string
): Promise<PlaybookRecord> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const playbookId = `pb_${crypto.randomBytes(8).toString("hex")}`;

  await db.insert(playbooks).values({
    playbookId,
    organizationId,
    name,
    description,
    attackType: "custom",
    steps: actions,
    isActive: true,
    createdBy,
  });

  const result = await db
    .select()
    .from(playbooks)
    .where(eq(playbooks.playbookId, playbookId))
    .limit(1);

  if (!result.length) throw new Error("Failed to create playbook");
  const pb = result[0];

  await db.insert(playbookAutomations).values({
    playbookId: pb.id,
    trigger,
    actions: actions as any,
  });

  return {
    id: pb.id,
    playbookId: pb.playbookId,
    organizationId: pb.organizationId,
    name: pb.name,
    description: pb.description || undefined,
    isActive: pb.isActive,
    createdBy: pb.createdBy,
    createdAt: pb.createdAt,
    updatedAt: pb.updatedAt,
  };
}

export async function listPlaybooks(organizationId: number): Promise<PlaybookRecord[]> {
  const db = await getDb();
  if (!db) return [];

  const results = await db
    .select()
    .from(playbooks)
    .where(eq(playbooks.organizationId, organizationId));

  return results.map((pb) => ({
    id: pb.id,
    playbookId: pb.playbookId,
    organizationId: pb.organizationId,
    name: pb.name,
    description: pb.description || undefined,
    isActive: pb.isActive,
    createdBy: pb.createdBy,
    createdAt: pb.createdAt,
    updatedAt: pb.updatedAt,
  }));
}

export async function getPlaybook(playbookId: string): Promise<PlaybookRecord | null> {
  const db = await getDb();
  if (!db) return null;

  const result = await db
    .select()
    .from(playbooks)
    .where(eq(playbooks.playbookId, playbookId))
    .limit(1);

  if (!result.length) return null;
  const pb = result[0];
  return {
    id: pb.id,
    playbookId: pb.playbookId,
    organizationId: pb.organizationId,
    name: pb.name,
    description: pb.description || undefined,
    isActive: pb.isActive,
    createdBy: pb.createdBy,
    createdAt: pb.createdAt,
    updatedAt: pb.updatedAt,
  };
}

export async function updatePlaybook(
  playbookId: string,
  updates: Partial<PlaybookRecord>
): Promise<PlaybookRecord | null> {
  const db = await getDb();
  if (!db) return null;
  const { id: _id, createdAt: _createdAt, ...updateData } = updates;
  await db
    .update(playbooks)
    .set({ ...updateData, updatedAt: new Date() })
    .where(eq(playbooks.playbookId, playbookId));
  return getPlaybook(playbookId);
}

export async function getPlaybookAutomationByPlaybookId(playbookId: string) {
  const db = await getDb();
  if (!db) return null;
  const playbook = await getPlaybook(playbookId);
  if (!playbook) return null;
  const rows = await db
    .select()
    .from(playbookAutomations)
    .where(eq(playbookAutomations.playbookId, playbook.id))
    .limit(1);
  return rows[0] ? { playbook, automation: rows[0] } : null;
}

export async function updatePlaybookAutomation(
  playbookId: string,
  updates: {
    name?: string;
    description?: string;
    isActive?: boolean;
    trigger?: PlaybookAutomationRecord["trigger"];
    actions?: PlaybookAutomationRecord["actions"];
  }
): Promise<PlaybookRecord | null> {
  const db = await getDb();
  if (!db) return null;
  const playbook = await getPlaybook(playbookId);
  if (!playbook) return null;

  const pbPatch: Record<string, any> = { updatedAt: new Date() };
  if (updates.name !== undefined) pbPatch.name = updates.name;
  if (updates.description !== undefined) pbPatch.description = updates.description;
  if (updates.isActive !== undefined) pbPatch.isActive = updates.isActive;
  if (updates.actions !== undefined) pbPatch.steps = updates.actions;
  await db.update(playbooks).set(pbPatch).where(eq(playbooks.playbookId, playbookId));

  if (updates.trigger !== undefined || updates.actions !== undefined) {
    const existingAuto = await db
      .select()
      .from(playbookAutomations)
      .where(eq(playbookAutomations.playbookId, playbook.id))
      .limit(1);
    if (existingAuto.length > 0) {
      const autoPatch: Record<string, any> = { updatedAt: new Date() };
      if (updates.trigger !== undefined) autoPatch.trigger = updates.trigger;
      if (updates.actions !== undefined) autoPatch.actions = updates.actions;
      await db
        .update(playbookAutomations)
        .set(autoPatch)
        .where(eq(playbookAutomations.id, existingAuto[0].id));
    } else if (updates.trigger && updates.actions) {
      await db.insert(playbookAutomations).values({
        playbookId: playbook.id,
        trigger: updates.trigger,
        actions: updates.actions as any,
      });
    }
  }
  return getPlaybook(playbookId);
}

export async function deletePlaybook(playbookId: string): Promise<boolean> {
  const db = await getDb();
  if (!db) return false;
  const playbook = await getPlaybook(playbookId);
  if (!playbook) return false;
  await db.delete(playbookAutomations).where(eq(playbookAutomations.playbookId, playbook.id));
  await db.delete(playbooks).where(eq(playbooks.playbookId, playbookId));
  return true;
}

export function evaluateTrigger(
  trigger: PlaybookAutomationRecord["trigger"],
  eventData: Record<string, any>
): boolean {
  if (!trigger.conditions || trigger.conditions.length === 0) return true;

  return trigger.conditions.every((condition) => {
    const value = eventData[condition.field];
    switch (condition.operator) {
      case "equals":
        return value === condition.value;
      case "greater_than":
        return Number(value) > Number(condition.value);
      case "less_than":
        return Number(value) < Number(condition.value);
      case "contains":
        return String(value ?? "").includes(String(condition.value));
      case "in":
        return Array.isArray(condition.value) && condition.value.includes(value);
      default:
        return false;
    }
  });
}

export async function executePlaybook(
  playbookId: string,
  triggeredBy: string,
  eventData: Record<string, any>,
  executedByUserId = 0
): Promise<PlaybookExecutionRecord> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  const playbook = await getPlaybook(playbookId);
  if (!playbook) throw new Error("Playbook not found");
  if (!playbook.isActive) throw new Error("Playbook is inactive");

  const automationResult = await db
    .select()
    .from(playbookAutomations)
    .where(eq(playbookAutomations.playbookId, playbook.id))
    .limit(1);

  if (!automationResult.length) throw new Error("Playbook automation not found");
  const automation = automationResult[0];

  if (!evaluateTrigger(automation.trigger, eventData)) {
    throw new Error("Trigger conditions not met");
  }

  const executionId = `exec_${crypto.randomBytes(8).toString("hex")}`;
  const startTime = new Date();
  const executionLog: PlaybookActionLog[] = [];

  for (const action of automation.actions) {
    const ts = new Date().toISOString();
    try {
      const outcome = await executeAction(
        action as PlaybookAutomationRecord["actions"][0],
        eventData,
        playbook.organizationId,
        executedByUserId || playbook.createdBy
      );
      executionLog.push({
        actionId: action.id,
        type: action.type,
        status: outcome.status,
        message: outcome.message,
        timestamp: ts,
      });
    } catch (error) {
      executionLog.push({
        actionId: action.id,
        type: action.type,
        status: "failed",
        message: error instanceof Error ? error.message : "Unknown error",
        timestamp: ts,
      });
    }
  }

  const hasFail = executionLog.some((l) => l.status === "failed");
  const hasSuccess = executionLog.some((l) => l.status === "success");
  const hasSkip = executionLog.some((l) => l.status === "skipped");
  const overallStatus: PlaybookExecutionRecord["status"] =
    hasFail && !hasSuccess
      ? "failed"
      : hasFail
        ? "partial"
        : hasSkip && !hasSuccess
          ? "skipped"
          : hasSkip
            ? "partial"
            : "completed";

  const endTime = new Date();
  const dbStatus = overallStatus === "failed" ? "failed" : "completed";

  await db.insert(playbookExecutions).values({
    executionId,
    playbookId: playbook.id,
    status: dbStatus,
    executedBy: executedByUserId || playbook.createdBy,
    startTime,
    endTime,
    result: {
      triggeredBy,
      overallStatus,
      eventData,
      executionLog,
    } as any,
  });

  return {
    id: executionId,
    playbookId: playbook.id,
    triggeredBy,
    eventData,
    status: overallStatus,
    executionLog,
    createdAt: startTime,
    updatedAt: endTime,
  };
}

async function executeAction(
  action: PlaybookAutomationRecord["actions"][0],
  eventData: Record<string, any>,
  organizationId: number,
  userId: number
): Promise<{ status: "success" | "skipped" | "failed"; message: string }> {
  const db = await getDb();
  const attackId = String(eventData.attackId || "manual-trigger");
  const severity = String(eventData.severity || "medium");
  const sourceIp = String(eventData.sourceIp || "unknown");
  const targetUrl = String(eventData.destinationUrl || eventData.target || "unknown");
  const trafficVolume = Number(eventData.trafficVolume || 0);
  const packetRate = Number(eventData.requestRate || 0);
  const attackType = String(eventData.type || "custom");

  switch (action.type) {
    case "notification": {
      if (!db) return { status: "failed", message: "Database not available" };
      const notificationId = `notif_${crypto.randomBytes(6).toString("hex")}`;
      const message = String(action.config?.message || `Playbook executed for ${attackId}`);
      await db.insert(notifications).values({
        notificationId,
        userId,
        organizationId,
        type: "playbook_executed",
        title: String(action.config?.title || "Playbook Notification"),
        message,
        severity: (["low", "medium", "high", "critical"].includes(severity) ? severity : "medium") as any,
        relatedAttackId: eventData.attackId ? String(eventData.attackId) : undefined,
        isRead: false,
      });
      realtimeServer.sendNotificationToUser(userId, organizationId, {
        notificationId,
        title: String(action.config?.title || "Playbook Notification"),
        message,
        severity,
      });
      return { status: "success", message: `DB notification ${notificationId} created` };
    }

    case "mitigation": {
      if (!db) return { status: "failed", message: "Database not available" };
      const target = String(action.config?.target || (sourceIp !== "unknown" ? sourceIp : ""));
      if (!target) {
        return { status: "skipped", message: "No mitigation target provided in action config or event data" };
      }
      const rawType = String(action.config?.action || "rate_limit");
      const allowedTypes = ["ip_block", "rate_limit", "captcha_challenge", "geo_block"] as const;
      const ruleType = (allowedTypes.includes(rawType as any) ? rawType : "rate_limit") as (typeof allowedTypes)[number];
      const ruleId = `rule_${crypto.randomBytes(6).toString("hex")}`;
      await db.insert(mitigationRules).values({
        ruleId,
        type: ruleType,
        target,
        isActive: true,
        threshold: action.config?.threshold ? Number(action.config.threshold) : undefined,
        duration: action.config?.duration ? Number(action.config.duration) : 3600,
        createdBy: userId || undefined,
      });
      return { status: "success", message: `Mitigation rule ${ruleId} (${ruleType} -> ${target}) stored in DB` };
    }

    case "webhook": {
      const url = String(action.config?.url || "").trim();
      if (!url) return { status: "skipped", message: "No webhook URL configured on action" };
      const res = await safeOutboundFetch(
        url,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ event: "playbook_action", attackId, eventData }),
        },
        { timeoutMs: 8000 }
      );
      return res.ok
        ? { status: "success", message: `Webhook delivered (HTTP ${res.status})` }
        : { status: "failed", message: `Webhook returned HTTP ${res.status}: ${res.text.slice(0, 120)}` };
    }

    case "slack":
    case "pagerduty":
    case "splunk":
    case "jira":
    case "servicenow": {
      const res = await integrationManager.dispatchToProvider(action.type as IntegrationProvider, {
        attackId,
        type: attackType,
        severity,
        sourceIp,
        targetUrl,
        trafficVolume,
        packetRate,
        description: String(action.config?.message || `Triggered by SentinelFlow playbook for ${attackId}.`),
      });
      return {
        status: res.status === "sent" ? "success" : res.status,
        message: res.detail,
      };
    }

    default:
      return { status: "failed", message: `Unknown action type: ${String(action.type)}` };
  }
}

export async function getExecution(executionId: string): Promise<PlaybookExecutionRecord | null> {
  const db = await getDb();
  if (!db) return null;
  const rows = await db
    .select()
    .from(playbookExecutions)
    .where(eq(playbookExecutions.executionId, executionId))
    .limit(1);
  if (!rows.length) return null;
  const row = rows[0];
  const res = (row.result || {}) as Record<string, any>;
  return {
    id: row.executionId,
    playbookId: row.playbookId,
    triggeredBy: String(res.triggeredBy || "manual"),
    eventData: (res.eventData as Record<string, any>) || {},
    status: (res.overallStatus as PlaybookExecutionRecord["status"]) || (row.status === "failed" ? "failed" : "completed"),
    executionLog: (res.executionLog as PlaybookActionLog[]) || [],
    createdAt: row.startTime || row.createdAt,
    updatedAt: row.endTime || row.createdAt,
  };
}

export async function listExecutions(playbookId: number, limit = 20): Promise<PlaybookExecutionRecord[]> {
  const db = await getDb();
  if (!db) return [];
  const rows = await db
    .select()
    .from(playbookExecutions)
    .where(eq(playbookExecutions.playbookId, playbookId))
    .orderBy(desc(playbookExecutions.createdAt))
    .limit(limit);
  return rows.map((row) => {
    const res = (row.result || {}) as Record<string, any>;
    return {
      id: row.executionId,
      playbookId: row.playbookId,
      triggeredBy: String(res.triggeredBy || "manual"),
      eventData: (res.eventData as Record<string, any>) || {},
      status: (res.overallStatus as PlaybookExecutionRecord["status"]) || (row.status === "failed" ? "failed" : "completed"),
      executionLog: (res.executionLog as PlaybookActionLog[]) || [],
      createdAt: row.startTime || row.createdAt,
      updatedAt: row.endTime || row.createdAt,
    };
  });
}
