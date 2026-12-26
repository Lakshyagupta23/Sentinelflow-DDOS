import { SlackIntegration, createSlackIntegration } from "./slack-real";
import { PagerDutyIntegration, createPagerDutyIntegration } from "./pagerduty";
import { SplunkIntegration, createSplunkIntegration } from "./splunk";
import { JiraIntegration, createJiraIntegration } from "./jira-real";
import { ServiceNowIntegration, createServiceNowIntegration } from "./servicenow-real";
import { verifyThreatIntelProvider } from "../external-threat-intel";

export type IntegrationProvider = "slack" | "pagerduty" | "splunk" | "jira" | "servicenow";
export type ThreatIntelProvider = "otx" | "shodan" | "abuseipdb";
export type TestableProvider = IntegrationProvider | ThreatIntelProvider;

export interface IntegrationDispatchResult {
  provider: IntegrationProvider;
  status: "sent" | "skipped" | "failed";
  detail: string;
}

export interface IntegrationTestResult {
  provider: TestableProvider;
  status: "sent" | "skipped" | "failed";
  detail: string;
}

export interface IntegrationStatus {
  provider: TestableProvider;
  label: string;
  configured: boolean;
  missingEnvVars: string[];
  mode: string;
}

function checkEnv(keys: string[]): string[] {
  return keys.filter((k) => !process.env[k]?.trim());
}

/**
 * Returns honest configuration status for every external integration without exposing secret values.
 */
export function getIntegrationStatuses(): IntegrationStatus[] {
  const hasSlackWebhook = Boolean(process.env.SLACK_WEBHOOK_URL?.trim());
  const hasSlackBot = Boolean(process.env.SLACK_BOT_TOKEN?.trim());

  return [
    {
      provider: "jira",
      label: "Jira REST API v3",
      configured: checkEnv(["JIRA_URL", "JIRA_USERNAME", "JIRA_API_TOKEN"]).length === 0,
      missingEnvVars: checkEnv(["JIRA_URL", "JIRA_USERNAME", "JIRA_API_TOKEN"]),
      mode: process.env.JIRA_PROJECT_KEY?.trim() ? `Project ${process.env.JIRA_PROJECT_KEY.trim()}` : "Project SEC (default)",
    },
    {
      provider: "servicenow",
      label: "ServiceNow Table API",
      configured: checkEnv(["SERVICENOW_INSTANCE", "SERVICENOW_USERNAME", "SERVICENOW_PASSWORD"]).length === 0,
      missingEnvVars: checkEnv(["SERVICENOW_INSTANCE", "SERVICENOW_USERNAME", "SERVICENOW_PASSWORD"]),
      mode: "Incident Table API",
    },
    {
      provider: "slack",
      label: "Slack Alerts",
      configured: hasSlackWebhook || hasSlackBot,
      missingEnvVars: hasSlackWebhook || hasSlackBot ? [] : ["SLACK_WEBHOOK_URL or SLACK_BOT_TOKEN"],
      mode: hasSlackBot ? `Bot Token (${process.env.SLACK_CHANNEL?.trim() || "#security-alerts"})` : hasSlackWebhook ? "Incoming Webhook" : "Unconfigured",
    },
    {
      provider: "pagerduty",
      label: "PagerDuty Incidents v2",
      configured: checkEnv(["PAGERDUTY_API_KEY", "PAGERDUTY_SERVICE_ID"]).length === 0,
      missingEnvVars: checkEnv(["PAGERDUTY_API_KEY", "PAGERDUTY_SERVICE_ID"]),
      mode: "REST API v2",
    },
    {
      provider: "splunk",
      label: "Splunk HEC",
      configured: checkEnv(["SPLUNK_HEC_URL", "SPLUNK_HEC_TOKEN"]).length === 0,
      missingEnvVars: checkEnv(["SPLUNK_HEC_URL", "SPLUNK_HEC_TOKEN"]),
      mode: `Index ${process.env.SPLUNK_INDEX?.trim() || "main"}`,
    },
    {
      provider: "otx",
      label: "AlienVault OTX",
      configured: Boolean(process.env.ALIENVAULT_OTX_API_KEY?.trim()),
      missingEnvVars: checkEnv(["ALIENVAULT_OTX_API_KEY"]),
      mode: "IP Reputation Feed",
    },
    {
      provider: "shodan",
      label: "Shodan",
      configured: Boolean(process.env.SHODAN_API_KEY?.trim()),
      missingEnvVars: checkEnv(["SHODAN_API_KEY"]),
      mode: "Host Vulnerability Lookup",
    },
    {
      provider: "abuseipdb",
      label: "AbuseIPDB",
      configured: Boolean(process.env.ABUSEIPDB_API_KEY?.trim()),
      missingEnvVars: checkEnv(["ABUSEIPDB_API_KEY"]),
      mode: "IP Abuse Confidence",
    },
  ];
}

/**
 * Dynamically creates integration clients from current process.env so credentials updated
 * between runs take effect immediately and unconfigured providers explicitly report "skipped".
 */
export class IntegrationManager {
  private getClients(): {
    slack: SlackIntegration | null;
    pagerduty: PagerDutyIntegration | null;
    splunk: SplunkIntegration | null;
    jira: JiraIntegration | null;
    servicenow: ServiceNowIntegration | null;
  } {
    return {
      slack: createSlackIntegration(),
      pagerduty: createPagerDutyIntegration(),
      splunk: createSplunkIntegration(),
      jira: createJiraIntegration(),
      servicenow: createServiceNowIntegration(),
    };
  }

  getStatus(): Record<IntegrationProvider, boolean> {
    const c = this.getClients();
    return {
      slack: c.slack !== null,
      pagerduty: c.pagerduty !== null,
      splunk: c.splunk !== null,
      jira: c.jira !== null,
      servicenow: c.servicenow !== null,
    };
  }

  async dispatchToProvider(
    provider: IntegrationProvider,
    payload: {
      attackId: string;
      type: string;
      severity: string;
      sourceIp: string;
      targetUrl: string;
      trafficVolume: number;
      packetRate: number;
      description: string;
    }
  ): Promise<IntegrationDispatchResult> {
    const clients = this.getClients();
    const startTime = new Date().toISOString();

    try {
      if (provider === "slack") {
        if (!clients.slack) {
          return { provider, status: "skipped", detail: "Slack not configured (missing SLACK_WEBHOOK_URL or SLACK_BOT_TOKEN)" };
        }
        const res = await clients.slack.sendAttackNotification(
          payload.attackId,
          payload.severity,
          payload.sourceIp,
          payload.targetUrl,
          payload.trafficVolume
        );
        return res.ok
          ? { provider, status: "sent", detail: `Slack alert sent (${res.ts ?? "ok"})` }
          : { provider, status: "failed", detail: res.error || "Slack delivery failed" };
      }

      if (provider === "pagerduty") {
        if (!clients.pagerduty) {
          return { provider, status: "skipped", detail: "PagerDuty not configured (missing PAGERDUTY_API_KEY or PAGERDUTY_SERVICE_ID)" };
        }
        const res = await clients.pagerduty.createAttackIncident({
          attackId: payload.attackId,
          type: payload.type,
          severity: payload.severity,
          sourceIp: payload.sourceIp,
          targetIp: payload.targetUrl,
          packetRate: payload.packetRate,
        });
        return res.success
          ? { provider, status: "sent", detail: `PagerDuty incident ${res.incidentId}` }
          : { provider, status: "failed", detail: "PagerDuty API rejected incident creation" };
      }

      if (provider === "splunk") {
        if (!clients.splunk) {
          return { provider, status: "skipped", detail: "Splunk not configured (missing SPLUNK_HEC_URL or SPLUNK_HEC_TOKEN)" };
        }
        const ok = await clients.splunk.sendAttackEvent({
          attackId: payload.attackId,
          type: payload.type,
          severity: payload.severity,
          sourceIp: payload.sourceIp,
          targetIp: payload.targetUrl,
          packetRate: payload.packetRate,
          startTime,
        });
        return ok
          ? { provider, status: "sent", detail: "Splunk HEC event accepted" }
          : { provider, status: "failed", detail: "Splunk HEC rejected event" };
      }

      if (provider === "jira") {
        if (!clients.jira) {
          return { provider, status: "skipped", detail: "Jira not configured (missing JIRA_URL, JIRA_USERNAME, or JIRA_API_TOKEN)" };
        }
        const inc = await clients.jira.createIncident(
          payload.attackId,
          payload.severity,
          payload.description,
          payload.sourceIp
        );
        return { provider, status: "sent", detail: `Jira issue ${inc.key} created` };
      }

      if (provider === "servicenow") {
        if (!clients.servicenow) {
          return { provider, status: "skipped", detail: "ServiceNow not configured (missing SERVICENOW_INSTANCE, SERVICENOW_USERNAME, or SERVICENOW_PASSWORD)" };
        }
        const inc = await clients.servicenow.createIncident(
          payload.attackId,
          payload.severity,
          payload.description,
          payload.sourceIp
        );
        return { provider, status: "sent", detail: `ServiceNow incident ${inc.number} created` };
      }

      return { provider, status: "failed", detail: `Unknown provider: ${provider}` };
    } catch (error) {
      return {
        provider,
        status: "failed",
        detail: error instanceof Error ? error.message : String(error),
      };
    }
  }

  async notifyAttack(attackData: {
    attackId: string;
    type: string;
    severity: string;
    sourceIp: string;
    targetIp: string;
    packetRate: number;
    trafficVolume?: number;
    startTime: string;
    protocol?: string;
    port?: number;
    excludeProviders?: IntegrationProvider[];
  }): Promise<IntegrationDispatchResult[]> {
    const excluded = new Set(attackData.excludeProviders ?? []);
    const providers: IntegrationProvider[] = ["slack", "pagerduty", "splunk", "jira", "servicenow"];
    return Promise.all(
      providers.map((provider) => {
        if (excluded.has(provider)) {
          return Promise.resolve<IntegrationDispatchResult>({
            provider,
            status: "skipped",
            detail: `Disabled by System Settings (${provider})`,
          });
        }
        return this.dispatchToProvider(provider, {
          attackId: attackData.attackId,
          type: attackData.type,
          severity: attackData.severity,
          sourceIp: attackData.sourceIp,
          targetUrl: attackData.targetIp,
          trafficVolume: attackData.trafficVolume ?? 0,
          packetRate: attackData.packetRate,
          description: `Automated alert from SentinelFlow (${attackData.type}, started ${attackData.startTime}).`,
        });
      })
    );
  }

  async testProvider(provider: TestableProvider): Promise<IntegrationTestResult> {
    if (provider === "abuseipdb") {
      if (!process.env.ABUSEIPDB_API_KEY?.trim()) {
        return { provider, status: "skipped", detail: "Missing ABUSEIPDB_API_KEY" };
      }
      const res = await verifyThreatIntelProvider("abuseipdb");
      return { provider, status: res.ok ? "sent" : "failed", detail: res.detail };
    }
    if (provider === "otx") {
      if (!process.env.ALIENVAULT_OTX_API_KEY?.trim()) {
        return { provider, status: "skipped", detail: "Missing ALIENVAULT_OTX_API_KEY" };
      }
      const res = await verifyThreatIntelProvider("otx");
      return { provider, status: res.ok ? "sent" : "failed", detail: res.detail };
    }
    if (provider === "shodan") {
      if (!process.env.SHODAN_API_KEY?.trim()) {
        return { provider, status: "skipped", detail: "Missing SHODAN_API_KEY" };
      }
      const res = await verifyThreatIntelProvider("shodan");
      return { provider, status: res.ok ? "sent" : "failed", detail: res.detail };
    }

    const clients = this.getClients();
    try {
      if (provider === "jira") {
        if (!clients.jira) return { provider, status: "skipped", detail: "Missing JIRA_URL, JIRA_USERNAME, or JIRA_API_TOKEN" };
        const res = await clients.jira.verifyConnectivity();
        return { provider, status: res.ok ? "sent" : "failed", detail: res.detail };
      }
      if (provider === "servicenow") {
        if (!clients.servicenow) return { provider, status: "skipped", detail: "Missing SERVICENOW_INSTANCE, SERVICENOW_USERNAME, or SERVICENOW_PASSWORD" };
        const res = await clients.servicenow.verifyConnectivity();
        return { provider, status: res.ok ? "sent" : "failed", detail: res.detail };
      }
      if (provider === "slack") {
        if (!clients.slack) return { provider, status: "skipped", detail: "Missing SLACK_WEBHOOK_URL or SLACK_BOT_TOKEN" };
        const res = await clients.slack.sendAlert("SentinelFlow Connectivity Test", "Live integration check succeeded.", "low");
        return res.ok
          ? { provider, status: "sent", detail: "Test message delivered to Slack" }
          : { provider, status: "failed", detail: res.error || "Slack test failed" };
      }
      if (provider === "splunk") {
        if (!clients.splunk) return { provider, status: "skipped", detail: "Missing SPLUNK_HEC_URL or SPLUNK_HEC_TOKEN" };
        const ok = await clients.splunk.sendEvent({
          sourcetype: "sentinelflow_test",
          event: { event_type: "connectivity_test", source: "sentinelflow", ts: new Date().toISOString() },
        });
        return ok
          ? { provider, status: "sent", detail: "Test event accepted by Splunk HEC" }
          : { provider, status: "failed", detail: "Splunk HEC rejected test event" };
      }
      if (provider === "pagerduty") {
        if (!clients.pagerduty) return { provider, status: "skipped", detail: "Missing PAGERDUTY_API_KEY or PAGERDUTY_SERVICE_ID" };
        const res = await clients.pagerduty.createIncident({
          title: "[TEST] SentinelFlow Connectivity Check",
          service_id: process.env.PAGERDUTY_SERVICE_ID!.trim(),
          urgency: "low",
          body: { type: "incident_body", details: "Automated connectivity test triggered from SentinelFlow System Settings." },
        });
        return res.success
          ? { provider, status: "sent", detail: `Test incident ${res.incidentId} created in PagerDuty` }
          : { provider, status: "failed", detail: "PagerDuty rejected test incident" };
      }
      return { provider, status: "failed", detail: `Unsupported provider: ${provider}` };
    } catch (err) {
      return { provider, status: "failed", detail: err instanceof Error ? err.message : String(err) };
    }
  }
}

export const integrationManager = new IntegrationManager();
