/**
 * Real Jira Cloud / Server REST API v3 Integration
 * Requires: JIRA_URL, JIRA_USERNAME, JIRA_API_TOKEN (optional: JIRA_PROJECT_KEY)
 */

import { ErrorRecovery } from "../error-handler";
import { safeOutboundFetch } from "../_core/urlSafety";

export interface JiraConfig {
  url: string;
  username: string;
  apiToken: string;
  projectKey: string;
}

export interface JiraIncident {
  key: string;
  id: string;
  url: string;
  status: string;
}

function toAdfDocument(text: string) {
  return {
    version: 1,
    type: "doc",
    content: text.split(/\n+/).map((line) => ({
      type: "paragraph",
      content: [{ type: "text", text: line || " " }],
    })),
  };
}

export class JiraIntegration {
  private config: JiraConfig;
  private baseUrl: string;
  private authHeader: string;

  constructor(config: JiraConfig) {
    this.config = config;
    this.baseUrl = config.url.replace(/\/+$/, "");
    this.authHeader = `Basic ${Buffer.from(`${config.username}:${config.apiToken}`).toString("base64")}`;
  }

  async createIncident(
    attackId: string,
    severity: string,
    description: string,
    sourceIp: string
  ): Promise<JiraIncident> {
    const issueType = this.mapSeverityToIssueType(severity);
    const body = {
      fields: {
        project: { key: this.config.projectKey },
        summary: `DDoS Attack Detected: ${attackId}`,
        description: toAdfDocument(
          `Attack ID: ${attackId}\nSeverity: ${severity}\nSource IP: ${sourceIp}\n\n${description}`
        ),
        issuetype: { name: issueType },
        priority: { name: this.mapSeverityToPriority(severity) },
        labels: ["ddos-attack", "automated", "sentinelflow"],
      },
    };

    return ErrorRecovery.retryWithBackoff(
      async () => {
        const response = await safeOutboundFetch(
          `${this.baseUrl}/rest/api/3/issue`,
          {
            method: "POST",
            headers: {
              Authorization: this.authHeader,
              "Content-Type": "application/json",
              Accept: "application/json",
            },
            body: JSON.stringify(body),
          },
          { timeoutMs: 10000 }
        );

        if (!response.ok) {
          throw new Error(`Jira API error (${response.status}): ${response.text || "request failed"}`);
        }

        const data = JSON.parse(response.text) as { key: string; id: string };
        return {
          key: data.key,
          id: data.id,
          url: `${this.baseUrl}/browse/${data.key}`,
          status: "created",
        };
      },
      3,
      150
    );
  }

  async updateIncident(issueKey: string, transitionId: string): Promise<void> {
    const response = await safeOutboundFetch(
      `${this.baseUrl}/rest/api/3/issue/${encodeURIComponent(issueKey)}/transitions`,
      {
        method: "POST",
        headers: {
          Authorization: this.authHeader,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          transition: { id: transitionId },
        }),
      },
      { timeoutMs: 10000 }
    );

    if (!response.ok) {
      throw new Error(`Jira transition error (${response.status}): ${response.text || "request failed"}`);
    }
  }

  async addComment(issueKey: string, comment: string): Promise<void> {
    const response = await safeOutboundFetch(
      `${this.baseUrl}/rest/api/3/issue/${encodeURIComponent(issueKey)}/comment`,
      {
        method: "POST",
        headers: {
          Authorization: this.authHeader,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ body: toAdfDocument(comment) }),
      },
      { timeoutMs: 10000 }
    );

    if (!response.ok) {
      throw new Error(`Jira comment error (${response.status}): ${response.text || "request failed"}`);
    }
  }

  async verifyConnectivity(): Promise<{ ok: boolean; detail: string }> {
    const response = await safeOutboundFetch(
      `${this.baseUrl}/rest/api/3/myself`,
      {
        method: "GET",
        headers: {
          Authorization: this.authHeader,
          Accept: "application/json",
        },
      },
      { timeoutMs: 8000 }
    );
    if (!response.ok) {
      return { ok: false, detail: `HTTP ${response.status}: ${response.text.slice(0, 160)}` };
    }
    return { ok: true, detail: `Authenticated to ${this.baseUrl} (project ${this.config.projectKey})` };
  }

  private mapSeverityToIssueType(severity: string): string {
    const mapping: Record<string, string> = {
      critical: "Bug",
      high: "Bug",
      medium: "Task",
      low: "Task",
    };
    return mapping[severity] || "Task";
  }

  private mapSeverityToPriority(severity: string): string {
    const mapping: Record<string, string> = {
      critical: "Highest",
      high: "High",
      medium: "Medium",
      low: "Low",
    };
    return mapping[severity] || "Medium";
  }
}

export function createJiraIntegration(): JiraIntegration | null {
  const url = process.env.JIRA_URL?.trim();
  const username = process.env.JIRA_USERNAME?.trim();
  const apiToken = process.env.JIRA_API_TOKEN?.trim();
  const projectKey = process.env.JIRA_PROJECT_KEY?.trim() || "SEC";

  if (!url || !username || !apiToken) {
    return null;
  }

  return new JiraIntegration({ url, username, apiToken, projectKey });
}
