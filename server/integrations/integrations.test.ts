import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { JiraIntegration } from "./jira-real";
import { ServiceNowIntegration } from "./servicenow-real";
import { SlackIntegration } from "./slack-real";
import { IntegrationManager, getIntegrationStatuses } from "./manager";

vi.mock("../_core/urlSafety", () => ({
  assertSafeWebhookUrl: vi.fn(async (raw: string) => {
    const u = new URL(raw);
    if (u.protocol !== "https:") throw new Error("Webhook URLs must use https://");
    return u;
  }),
  safeOutboundFetch: vi.fn(async (url: string, init: RequestInit) => {
    if (url.includes("/rest/api/3/project/")) {
      return {
        status: 200,
        ok: true,
        text: JSON.stringify({
          issueTypes: [
            { name: "[System] Incident", subtask: false },
            { name: "Task", subtask: false },
            { name: "Sub-task", subtask: true },
          ],
        }),
      };
    }
    if (url.includes("api/3/issue") && !url.includes("/transitions") && !url.includes("/comment")) {
      return { status: 201, ok: true, text: JSON.stringify({ key: "SEC-42", id: "10042" }) };
    }
    if (url.includes("/api/now/table/incident")) {
      if (init.method === "POST") {
        return {
          status: 201,
          ok: true,
          text: JSON.stringify({ result: { number: "INC0012345", sys_id: "abc123", state: "1" } }),
        };
      }
      return { status: 200, ok: true, text: JSON.stringify({ result: [] }) };
    }
    if (url.includes("slack.com/api/chat.postMessage")) {
      return { status: 200, ok: true, text: JSON.stringify({ ok: true, ts: "1700000000.000100" }) };
    }
    if (url.includes("hooks.slack.com")) {
      return { status: 200, ok: true, text: "ok" };
    }
    return { status: 404, ok: false, text: "Not found" };
  }),
}));

import { safeOutboundFetch } from "../_core/urlSafety";

const ENV_KEYS = [
  "JIRA_URL", "JIRA_USERNAME", "JIRA_API_TOKEN", "JIRA_PROJECT_KEY",
  "SERVICENOW_INSTANCE", "SERVICENOW_USERNAME", "SERVICENOW_PASSWORD",
  "SLACK_WEBHOOK_URL", "SLACK_BOT_TOKEN", "SLACK_CHANNEL",
  "PAGERDUTY_API_KEY", "PAGERDUTY_SERVICE_ID",
  "SPLUNK_HEC_URL", "SPLUNK_HEC_TOKEN",
  "ALIENVAULT_OTX_API_KEY", "SHODAN_API_KEY", "ABUSEIPDB_API_KEY",
];

describe("Real External Integrations (wired)", () => {
  const backup: Record<string, string | undefined> = {};

  beforeEach(() => {
    vi.clearAllMocks();
    for (const k of ENV_KEYS) {
      backup[k] = process.env[k];
      delete process.env[k];
    }
  });

  afterEach(() => {
    for (const k of ENV_KEYS) {
      if (backup[k] === undefined) delete process.env[k];
      else process.env[k] = backup[k];
    }
  });

  it("JiraIntegration calls singular /rest/api/3/issue with ADF description JSON", async () => {
    const jira = new JiraIntegration({
      url: "https://acme.atlassian.net/",
      username: "sec@acme.test",
      apiToken: "tok",
      projectKey: "SEC",
    });

    const res = await jira.createIncident("atk_1", "critical", "SYN flood", "198.51.100.1");
    expect(res.key).toBe("SEC-42");
    expect(res.url).toBe("https://acme.atlassian.net/browse/SEC-42");

    const issueCall = vi.mocked(safeOutboundFetch).mock.calls.find(([u]) => String(u).endsWith("/rest/api/3/issue"))!;
    expect(issueCall).toBeTruthy();
    const [calledUrl, init] = issueCall;
    expect(calledUrl).toBe("https://acme.atlassian.net/rest/api/3/issue");
    const parsed = JSON.parse(String(init.body));
    expect(parsed.fields.issuetype.name).toBe("[System] Incident");
    expect(parsed.fields.description.type).toBe("doc");
    expect(parsed.fields.description.version).toBe(1);
  });

  it("JiraIntegration calls singular /comment endpoint", async () => {
    const jira = new JiraIntegration({
      url: "https://acme.atlassian.net",
      username: "sec@acme.test",
      apiToken: "tok",
      projectKey: "SEC",
    });
    vi.mocked(safeOutboundFetch).mockResolvedValueOnce({ status: 201, ok: true, text: "{}" });
    await jira.addComment("SEC-42", "Mitigation applied");
    const [calledUrl] = vi.mocked(safeOutboundFetch).mock.calls[0];
    expect(calledUrl).toBe("https://acme.atlassian.net/rest/api/3/issue/SEC-42/comment");
  });

  it("ServiceNowIntegration normalizes instance and throws on non-OK updates", async () => {
    const snow = new ServiceNowIntegration({
      instance: "dev12345",
      username: "admin",
      password: "pw",
    });
    const inc = await snow.createIncident("atk_2", "high", "UDP flood", "203.0.113.5");
    expect(inc.number).toBe("INC0012345");
    expect(inc.url).toContain("https://dev12345.service-now.com/");

    vi.mocked(safeOutboundFetch).mockResolvedValueOnce({ status: 403, ok: false, text: "Forbidden" });
    await expect(snow.updateIncident("abc123", "resolved", "done")).rejects.toThrow(/403/);
  });

  it("SlackIntegration supports both Bot Token API and Incoming Webhook", async () => {
    const bot = new SlackIntegration({ botToken: "test-bot-token", channel: "#soc" });
    const botRes = await bot.sendAlert("Test", "Hello", "high");
    expect(botRes.ok).toBe(true);
    expect(vi.mocked(safeOutboundFetch).mock.calls[0][0]).toBe("https://slack.com/api/chat.postMessage");

    const hook = new SlackIntegration({ webhookUrl: "https://hooks.slack.com/services/T/B/X" });
    const hookRes = await hook.sendAlert("Test", "Hello", "low");
    expect(hookRes.ok).toBe(true);
  });

  it("IntegrationManager reports honest skipped status when credentials are missing", async () => {
    const mgr = new IntegrationManager();
    const results = await mgr.notifyAttack({
      attackId: "atk_9",
      type: "volumetric",
      severity: "critical",
      sourceIp: "198.51.100.9",
      targetIp: "https://api.acme.test",
      packetRate: 5000,
      trafficVolume: 120,
      startTime: new Date().toISOString(),
    });
    expect(results).toHaveLength(5);
    expect(results.every((r) => r.status === "skipped")).toBe(true);
  });

  it("getIntegrationStatuses never leaks secret values and flags missing env vars", () => {
    process.env.JIRA_URL = "https://acme.atlassian.net";
    process.env.JIRA_API_TOKEN = "SUPER_SECRET_SHOULD_NOT_APPEAR";
    const statuses = getIntegrationStatuses();
    const json = JSON.stringify(statuses);
    expect(json).not.toContain("SUPER_SECRET_SHOULD_NOT_APPEAR");
    const jira = statuses.find((s) => s.provider === "jira")!;
    expect(jira.configured).toBe(false);
    expect(jira.missingEnvVars).toEqual(["JIRA_USERNAME"]);
  });

  it("IntegrationManager.testProvider returns honest skipped status for unconfigured threat-intel feeds", async () => {
    const mgr = new IntegrationManager();
    const abuse = await mgr.testProvider("abuseipdb");
    expect(abuse).toEqual({
      provider: "abuseipdb",
      status: "skipped",
      detail: "Missing ABUSEIPDB_API_KEY",
    });
    const otx = await mgr.testProvider("otx");
    expect(otx.status).toBe("skipped");
    expect(otx.detail).toContain("ALIENVAULT_OTX_API_KEY");
    const shodan = await mgr.testProvider("shodan");
    expect(shodan.status).toBe("skipped");
    expect(shodan.detail).toContain("SHODAN_API_KEY");
  });
});
