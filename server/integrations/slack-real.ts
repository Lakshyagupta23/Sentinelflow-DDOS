/**
 * Real Slack API Integration
 * Supports either SLACK_WEBHOOK_URL (SSRF-validated HTTPS) or SLACK_BOT_TOKEN + SLACK_CHANNEL.
 */

import { ErrorRecovery } from "../error-handler";
import { safeOutboundFetch } from "../_core/urlSafety";

export interface SlackConfig {
  webhookUrl?: string;
  botToken?: string;
  channel?: string;
}

export interface SlackMessage {
  ok: boolean;
  ts?: string;
  error?: string;
}

export class SlackIntegration {
  private config: SlackConfig;

  constructor(config: SlackConfig) {
    this.config = config;
  }

  async sendAttackNotification(
    attackId: string,
    severity: string,
    sourceIp: string,
    targetUrl: string,
    traffic: number
  ): Promise<SlackMessage> {
    const color = this.getSeverityColor(severity);
    const emoji = this.getSeverityEmoji(severity);

    const message = {
      text: `${emoji} DDoS Attack Detected (${severity.toUpperCase()}) - ${attackId}`,
      blocks: [
        {
          type: "header",
          text: {
            type: "plain_text",
            text: `${emoji} DDoS Attack Detected`,
            emoji: true,
          },
        },
        {
          type: "section",
          fields: [
            { type: "mrkdwn", text: `*Attack ID:*\n${attackId}` },
            { type: "mrkdwn", text: `*Severity:*\n${severity.toUpperCase()}` },
            { type: "mrkdwn", text: `*Source IP:*\n${sourceIp}` },
            { type: "mrkdwn", text: `*Traffic:*\n${traffic} Gbps` },
            { type: "mrkdwn", text: `*Target:*\n${targetUrl}` },
            { type: "mrkdwn", text: `*Timestamp:*\n${new Date().toISOString()}` },
          ],
        },
      ],
      attachments: [
        {
          color,
          fields: [{ title: "Status", value: "Alert Dispatched", short: true }],
        },
      ],
    };

    return this.sendMessage(message);
  }

  async sendMitigationUpdate(
    attackId: string,
    status: string,
    blockedTraffic: number,
    mitigationTime: number
  ): Promise<SlackMessage> {
    const message = {
      text: `Mitigation update for ${attackId}: ${status}`,
      blocks: [
        {
          type: "section",
          text: {
            type: "mrkdwn",
            text: `*Mitigation Update*\n\n*Attack ID:* ${attackId}\n*Status:* ${status}\n*Traffic Affected:* ${blockedTraffic} Gbps\n*Elapsed:* ${mitigationTime}ms`,
          },
        },
      ],
    };

    return this.sendMessage(message);
  }

  async sendAlert(title: string, message: string, severity: string): Promise<SlackMessage> {
    const color = this.getSeverityColor(severity);
    return this.sendMessage({
      text: `${title}: ${message}`,
      attachments: [
        {
          color,
          title,
          text: message,
          ts: Math.floor(Date.now() / 1000),
        },
      ],
    });
  }

  async sendMessage(payload: Record<string, any>): Promise<SlackMessage> {
    // Prefer Bot Token API when configured so channel routing works dynamically.
    if (this.config.botToken) {
      try {
        const res = await ErrorRecovery.retryWithBackoff(
          async () => {
            const response = await safeOutboundFetch(
              "https://slack.com/api/chat.postMessage",
              {
                method: "POST",
                headers: {
                  Authorization: `Bearer ${this.config.botToken}`,
                  "Content-Type": "application/json; charset=utf-8",
                },
                body: JSON.stringify({
                  channel: payload.channel || this.config.channel || "#security-alerts",
                  ...payload,
                }),
              },
              { timeoutMs: 8000 }
            );
            if (!response.ok) {
              throw new Error(`Slack API HTTP ${response.status}`);
            }
            const parsed = JSON.parse(response.text) as { ok?: boolean; ts?: string; error?: string };
            if (!parsed.ok) {
              throw new Error(parsed.error || "Slack API returned ok: false");
            }
            return parsed;
          },
          2,
          150
        );
        return { ok: true, ts: res.ts };
      } catch (error) {
        return { ok: false, error: error instanceof Error ? error.message : "Slack API error" };
      }
    }

    if (!this.config.webhookUrl) {
      return { ok: false, error: "Slack integration not configured" };
    }

    try {
      const ok = await ErrorRecovery.retryWithBackoff(
        async () => {
          const response = await safeOutboundFetch(
            this.config.webhookUrl!,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(payload),
            },
            { timeoutMs: 8000 }
          );
          if (!response.ok) {
            throw new Error(`Slack webhook HTTP ${response.status}: ${response.text}`);
          }
          return response.text.trim().toLowerCase() === "ok";
        },
        2,
        150
      );

      return ok
        ? { ok: true, ts: new Date().toISOString() }
        : { ok: false, error: "Slack webhook did not return 'ok'" };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : "Slack webhook error" };
    }
  }

  private getSeverityColor(severity: string): string {
    const colors: Record<string, string> = {
      critical: "#DC2626",
      high: "#EA580C",
      medium: "#D97706",
      low: "#16A34A",
    };
    return colors[severity] || "#2563EB";
  }

  private getSeverityEmoji(severity: string): string {
    const emojis: Record<string, string> = {
      critical: "[CRITICAL]",
      high: "[HIGH]",
      medium: "[MEDIUM]",
      low: "[LOW]",
    };
    return emojis[severity] || "[INFO]";
  }
}

export function createSlackIntegration(): SlackIntegration | null {
  const webhookUrl = process.env.SLACK_WEBHOOK_URL?.trim();
  const botToken = process.env.SLACK_BOT_TOKEN?.trim();
  const channel = process.env.SLACK_CHANNEL?.trim() || "#security-alerts";

  if (!webhookUrl && !botToken) {
    return null;
  }

  return new SlackIntegration({ webhookUrl, botToken, channel });
}
