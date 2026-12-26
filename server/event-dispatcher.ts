import { and, eq } from "drizzle-orm";
import { nanoid } from "nanoid";
import { alertRules, notifications, playbooks, playbookAutomations } from "../drizzle/schema";
import { getDb, getCachedSystemSettings } from "./db";
import { evaluateAlertRule } from "./advanced-services";
import { integrationManager, type IntegrationDispatchResult } from "./integrations/manager";
import { deliverWebhook, listWebhooks } from "./webhooks-db";
import { executePlaybook } from "./playbook-engine-db";
import { realtimeServer } from "./websocket";
import { safeOutboundFetch } from "./_core/urlSafety";
import { getMetricsCollector } from "./monitoring/metrics";

export interface SecurityEventInput {
  eventType: "attack_detected" | "alert_triggered" | "mitigation_applied" | "playbook_executed";
  organizationId: number;
  actorUserId?: number;
  attackId: string;
  type: string;
  severity: "low" | "medium" | "high" | "critical";
  sourceIp: string;
  destinationUrl: string;
  trafficVolume: number;
  requestRate: number;
  sourceCountry?: string;
  description?: string;
}

export interface EventDispatchSummary {
  integrations: IntegrationDispatchResult[];
  matchedAlertRules: Array<{ ruleId: string; name: string; actionsRun: string[] }>;
  webhooksAttempted: number;
  webhooksSucceeded: number;
  playbooksExecuted: Array<{ playbookId: string; status: string }>;
}

/**
 * Unified real-time event dispatcher called on telemetry anomalies and manual attack creation.
 * - Respects system_settings toggles (enableSlackAlerts, enableWebhookAlerts)
 * - Dispatches configured external integrations (Jira, Slack, PagerDuty, ServiceNow, Splunk)
 * - Evaluates all active custom alert_rules and executes matching notification/slack/webhook actions
 * - Delivers matching HMAC-signed organization webhooks with retryPolicy
 * - Triggers active automated playbooks matching the event type
 */
export async function dispatchSecurityEvent(input: SecurityEventInput): Promise<EventDispatchSummary> {
  const summary: EventDispatchSummary = {
    integrations: [],
    matchedAlertRules: [],
    webhooksAttempted: 0,
    webhooksSucceeded: 0,
    playbooksExecuted: [],
  };

  const settings = await getCachedSystemSettings();
  const slackAllowed = settings.enableSlackAlerts !== false;
  const webhooksAllowed = settings.enableWebhookAlerts !== false;
  const startTime = new Date().toISOString();
  const metrics = getMetricsCollector();

  const eventData: Record<string, any> = {
    eventType: input.eventType,
    attackId: input.attackId,
    type: input.type,
    severity: input.severity,
    sourceIp: input.sourceIp,
    destinationUrl: input.destinationUrl,
    trafficVolume: input.trafficVolume,
    requestRate: input.requestRate,
    sourceCountry: input.sourceCountry ?? "XX",
    startTime,
  };

  // 1. Dispatch configured external integrations (truly skipping Slack when disabled in system_settings)
  if (input.eventType === "attack_detected") {
    summary.integrations = await integrationManager.notifyAttack({
      attackId: input.attackId,
      type: input.type,
      severity: input.severity,
      sourceIp: input.sourceIp,
      targetIp: input.destinationUrl,
      packetRate: input.requestRate,
      trafficVolume: input.trafficVolume,
      startTime,
      excludeProviders: slackAllowed ? undefined : ["slack"],
    });
  }

  const database = await getDb();
  if (!database) return summary;

  // 2. Evaluate active custom alert_rules for this organization
  try {
    const rules = await database
      .select()
      .from(alertRules)
      .where(and(eq(alertRules.organizationId, input.organizationId), eq(alertRules.isActive, true)));

    for (const rule of rules) {
      const matched = await evaluateAlertRule(rule, eventData);
      if (!matched) continue;

      const actionsRun: string[] = [];
      const actions = Array.isArray(rule.actions) ? rule.actions : [];

      // Always create a persistent in-app notification for the rule creator
      const notifId = `notif_${nanoid(10)}`;
      const msg = `Alert rule "${rule.name}" matched ${input.type} (${input.severity}) from ${input.sourceIp}.`;
      await database
        .insert(notifications)
        .values({
          notificationId: notifId,
          userId: rule.createdBy || input.actorUserId || 0,
          organizationId: input.organizationId,
          type: "alert_triggered",
          title: `Rule Triggered: ${rule.name}`,
          message: msg,
          severity: input.severity,
          relatedAttackId: input.attackId,
          isRead: false,
        })
        .catch(() => undefined);

      realtimeServer.sendNotificationToUser(rule.createdBy || input.actorUserId || 0, input.organizationId, {
        notificationId: notifId,
        title: `Rule Triggered: ${rule.name}`,
        message: msg,
        severity: input.severity,
      });
      actionsRun.push("in_app_notification");

      for (const action of actions) {
        if (action.type === "slack") {
          if (!slackAllowed) {
            actionsRun.push("slack:skipped_by_settings");
            continue;
          }
          const slackRes = await integrationManager.dispatchToProvider("slack", {
            attackId: input.attackId,
            type: input.type,
            severity: input.severity,
            sourceIp: input.sourceIp,
            targetUrl: input.destinationUrl,
            trafficVolume: input.trafficVolume,
            packetRate: input.requestRate,
            description: msg,
          });
          actionsRun.push(`slack:${slackRes.status}`);
        } else if (action.type === "webhook" && action.target) {
          if (!webhooksAllowed) {
            actionsRun.push("webhook:skipped_by_settings");
            continue;
          }
          try {
            const res = await safeOutboundFetch(
              action.target,
              {
                method: "POST",
                headers: { "Content-Type": "application/json", "X-SentinelFlow-Rule": rule.ruleId },
                body: JSON.stringify({ event: "alert_rule_matched", rule: rule.name, ...eventData }),
              },
              { timeoutMs: 8000 }
            );
            actionsRun.push(res.ok ? `webhook:sent(${res.status})` : `webhook:failed(${res.status})`);
          } catch (err) {
            actionsRun.push(`webhook:failed(${err instanceof Error ? err.message.slice(0, 60) : "error"})`);
          }
        } else if (action.type === "email" || action.type === "sms") {
          actionsRun.push(`${action.type}:skipped_unconfigured`);
        }
      }

      summary.matchedAlertRules.push({ ruleId: rule.ruleId, name: rule.name, actionsRun });
    }
  } catch (err) {
    console.error("[EventDispatcher] Alert rules evaluation failed:", err);
  }

  // 3. Deliver registered HMAC-signed organization webhooks matching eventType
  if (webhooksAllowed) {
    try {
      const hooks = await listWebhooks(input.organizationId);
      const matchingHooks = hooks.filter(
        (w) => w.isActive && Array.isArray(w.events) && w.events.includes(input.eventType)
      );
      for (const hook of matchingHooks) {
        summary.webhooksAttempted += 1;
        const delivery = await deliverWebhook(hook.webhookId, input.eventType, eventData);
        const ok = delivery?.status === "success";
        if (ok) summary.webhooksSucceeded += 1;
        metrics.recordWebhookDelivery(ok, delivery?.retryCount ?? 0);
      }
    } catch (err) {
      console.error("[EventDispatcher] Webhook dispatch failed:", err);
    }
  }

  // 4. Execute active automated playbooks matching eventType
  try {
    const autoPlaybooks = await database
      .select({ playbookId: playbooks.playbookId, trigger: playbookAutomations.trigger })
      .from(playbooks)
      .innerJoin(playbookAutomations, eq(playbooks.id, playbookAutomations.playbookId))
      .where(and(eq(playbooks.organizationId, input.organizationId), eq(playbooks.isActive, true)));

    for (const pb of autoPlaybooks) {
      const triggerType = (pb.trigger as any)?.type;
      if (triggerType === input.eventType) {
        try {
          const res = await executePlaybook(pb.playbookId, input.attackId, eventData, input.actorUserId ?? 0);
          summary.playbooksExecuted.push({ playbookId: pb.playbookId, status: res.status });
        } catch (err) {
          console.error(`[EventDispatcher] Playbook ${pb.playbookId} failed:`, err);
          summary.playbooksExecuted.push({ playbookId: pb.playbookId, status: "failed" });
        }
      }
    }
  } catch (err) {
    console.error("[EventDispatcher] Playbook lookup failed:", err);
  }

  return summary;
}
