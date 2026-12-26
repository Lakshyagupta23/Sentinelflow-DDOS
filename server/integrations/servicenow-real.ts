/**
 * Real ServiceNow Table API Integration
 * Requires: SERVICENOW_INSTANCE, SERVICENOW_USERNAME, SERVICENOW_PASSWORD
 */

import { safeOutboundFetch } from "../_core/urlSafety";

export interface ServiceNowConfig {
  instance: string;
  username: string;
  password: string;
}

export interface ServiceNowIncident {
  number: string;
  sysId: string;
  url: string;
  state: string;
}

function normalizeServiceNowBaseUrl(rawInstance: string): string {
  const trimmed = rawInstance.trim().replace(/\/+$/, "");
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (trimmed.includes(".")) return `https://${trimmed}`;
  return `https://${trimmed}.service-now.com`;
}

export class ServiceNowIntegration {
  private baseUrl: string;
  private authHeader: string;

  constructor(config: ServiceNowConfig) {
    this.baseUrl = normalizeServiceNowBaseUrl(config.instance);
    this.authHeader = `Basic ${Buffer.from(`${config.username}:${config.password}`).toString("base64")}`;
  }

  async createIncident(
    attackId: string,
    severity: string,
    description: string,
    sourceIp: string
  ): Promise<ServiceNowIncident> {
    const body = {
      short_description: `DDoS Attack Detected: ${attackId}`,
      description: `Attack ID: ${attackId}\nSeverity: ${severity}\nSource IP: ${sourceIp}\n\n${description}`,
      urgency: this.mapSeverityToUrgency(severity),
      impact: this.mapSeverityToImpact(severity),
      category: "Security",
      subcategory: "DDoS Attack",
      assignment_group: "Security Team",
      tags: "ddos_attack,automated,sentinelflow",
    };

    const response = await safeOutboundFetch(
      `${this.baseUrl}/api/now/table/incident`,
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
      throw new Error(`ServiceNow API error (${response.status}): ${response.text || "request failed"}`);
    }

    const data = JSON.parse(response.text) as {
      result: { number: string; sys_id: string; state: string };
    };
    const result = data.result;

    return {
      number: result.number,
      sysId: result.sys_id,
      url: `${this.baseUrl}/nav_to.do?uri=incident.do?sys_id=${result.sys_id}`,
      state: result.state,
    };
  }

  async updateIncident(sysId: string, state: string, notes: string): Promise<void> {
    const stateMap: Record<string, number> = {
      new: 1,
      in_progress: 2,
      on_hold: 3,
      resolved: 6,
      closed: 7,
    };

    const response = await safeOutboundFetch(
      `${this.baseUrl}/api/now/table/incident/${encodeURIComponent(sysId)}`,
      {
        method: "PATCH",
        headers: {
          Authorization: this.authHeader,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          state: stateMap[state] || 2,
          work_notes: notes,
        }),
      },
      { timeoutMs: 10000 }
    );

    if (!response.ok) {
      throw new Error(`ServiceNow update error (${response.status}): ${response.text || "request failed"}`);
    }
  }

  async addWorkNote(sysId: string, note: string): Promise<void> {
    const response = await safeOutboundFetch(
      `${this.baseUrl}/api/now/table/incident/${encodeURIComponent(sysId)}`,
      {
        method: "PATCH",
        headers: {
          Authorization: this.authHeader,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ work_notes: note }),
      },
      { timeoutMs: 10000 }
    );

    if (!response.ok) {
      throw new Error(`ServiceNow work note error (${response.status}): ${response.text || "request failed"}`);
    }
  }

  async escalateIncident(sysId: string, assignmentGroup: string): Promise<void> {
    const response = await safeOutboundFetch(
      `${this.baseUrl}/api/now/table/incident/${encodeURIComponent(sysId)}`,
      {
        method: "PATCH",
        headers: {
          Authorization: this.authHeader,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          assignment_group: assignmentGroup,
          urgency: 1,
          impact: 1,
          work_notes: "Incident escalated due to severity",
        }),
      },
      { timeoutMs: 10000 }
    );

    if (!response.ok) {
      throw new Error(`ServiceNow escalate error (${response.status}): ${response.text || "request failed"}`);
    }
  }

  async verifyConnectivity(): Promise<{ ok: boolean; detail: string }> {
    const response = await safeOutboundFetch(
      `${this.baseUrl}/api/now/table/incident?sysparm_limit=1`,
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
    return { ok: true, detail: `Connected to ${this.baseUrl}` };
  }

  private mapSeverityToUrgency(severity: string): number {
    const mapping: Record<string, number> = { critical: 1, high: 2, medium: 3, low: 4 };
    return mapping[severity] || 3;
  }

  private mapSeverityToImpact(severity: string): number {
    const mapping: Record<string, number> = { critical: 1, high: 2, medium: 3, low: 4 };
    return mapping[severity] || 3;
  }
}

export function createServiceNowIntegration(): ServiceNowIntegration | null {
  const instance = process.env.SERVICENOW_INSTANCE?.trim();
  const username = process.env.SERVICENOW_USERNAME?.trim();
  const password = process.env.SERVICENOW_PASSWORD?.trim();

  if (!instance || !username || !password) {
    return null;
  }

  return new ServiceNowIntegration({ instance, username, password });
}
