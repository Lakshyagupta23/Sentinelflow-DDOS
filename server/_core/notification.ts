import { ENV } from "./env";

export type NotificationPayload = {
  title: string;
  content: string;
};

/**
 * Delivers owner notifications to an optional webhook URL (OWNER_WEBHOOK_URL),
 * or logs them locally when no external webhook is configured.
 */
export async function notifyOwner(payload: NotificationPayload): Promise<boolean> {
  if (!ENV.ownerWebhookUrl) {
    console.info(`[Notification] ${payload.title}: ${payload.content}`);
    return false;
  }

  try {
    const res = await fetch(ENV.ownerWebhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title: payload.title,
        content: payload.content,
        timestamp: new Date().toISOString(),
      }),
    });
    return res.ok;
  } catch (error) {
    console.warn("[Notification] Webhook delivery failed:", error);
    return false;
  }
}
