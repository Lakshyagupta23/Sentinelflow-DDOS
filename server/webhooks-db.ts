import { getDb } from "./db";
import { webhooks, webhookDeliveries } from "../drizzle/schema";
import { eq, desc } from "drizzle-orm";
import crypto from "crypto";
import { assertSafeWebhookUrl } from "./_core/urlSafety";

export interface WebhookConfig {
  url: string;
  secret: string;
  events: string[];
  isActive: boolean;
  retryPolicy: {
    maxRetries: number;
    retryDelayMs: number;
    backoffMultiplier: number;
  };
}

export interface WebhookRecord {
  id: number;
  webhookId: string;
  organizationId: number;
  url: string;
  secret: string;
  events: string[];
  isActive: boolean;
  retryPolicy: {
    maxRetries: number;
    retryDelayMs: number;
    backoffMultiplier: number;
  };
  createdAt: Date;
  updatedAt: Date;
}

export async function registerWebhook(
  organizationId: number,
  config: WebhookConfig,
  createdBy = 0
): Promise<WebhookRecord> {
  const db = await getDb();
  if (!db) throw new Error("Database not available");

  await assertSafeWebhookUrl(config.url);
  
  const webhookId = `wh_${crypto.randomBytes(8).toString("hex")}`;
  
  await db.insert(webhooks).values({
    webhookId,
    organizationId,
    name: config.url,
    url: config.url,
    secret: config.secret,
    events: config.events,
    isActive: config.isActive,
    retryPolicy: config.retryPolicy,
    createdBy,
  });

  const result = await db
    .select()
    .from(webhooks)
    .where(eq(webhooks.webhookId, webhookId))
    .limit(1);

  if (!result.length) throw new Error("Failed to create webhook");

  const w = result[0];
  return {
    id: w.id,
    webhookId: w.webhookId,
    organizationId: w.organizationId,
    url: w.url,
    secret: w.secret,
    events: w.events,
    isActive: w.isActive,
    retryPolicy: w.retryPolicy,
    createdAt: w.createdAt,
    updatedAt: w.updatedAt,
  };
}

export async function listWebhooks(organizationId: number): Promise<WebhookRecord[]> {
  const db = await getDb();
  if (!db) return [];
  
  const results = await db
    .select()
    .from(webhooks)
    .where(eq(webhooks.organizationId, organizationId));

  return results.map((w) => ({
    id: w.id,
    webhookId: w.webhookId,
    organizationId: w.organizationId,
    url: w.url,
    secret: w.secret,
    events: w.events,
    isActive: w.isActive,
    retryPolicy: w.retryPolicy,
    createdAt: w.createdAt,
    updatedAt: w.updatedAt,
  }));
}

export async function getWebhook(webhookId: string): Promise<WebhookRecord | null> {
  const db = await getDb();
  if (!db) return null;
  
  const result = await db
    .select()
    .from(webhooks)
    .where(eq(webhooks.webhookId, webhookId))
    .limit(1);

  if (!result.length) return null;

  const w = result[0];
  return {
    id: w.id,
    webhookId: w.webhookId,
    organizationId: w.organizationId,
    url: w.url,
    secret: w.secret,
    events: w.events,
    isActive: w.isActive,
    retryPolicy: w.retryPolicy,
    createdAt: w.createdAt,
    updatedAt: w.updatedAt,
  };
}

export async function updateWebhook(
  webhookId: string,
  updates: Partial<WebhookConfig>
): Promise<WebhookRecord | null> {
  const db = await getDb();
  if (!db) return null;

  if (updates.url) {
    await assertSafeWebhookUrl(updates.url);
  }
  
  await db
    .update(webhooks)
    .set({
      ...updates,
      updatedAt: new Date(),
    })
    .where(eq(webhooks.webhookId, webhookId));

  return getWebhook(webhookId);
}

export async function deleteWebhook(webhookId: string): Promise<boolean> {
  const db = await getDb();
  if (!db) return false;
  
  const result = await db
    .delete(webhooks)
    .where(eq(webhooks.webhookId, webhookId));

  const header = Array.isArray(result) ? result[0] : result;
  return Boolean((header as { affectedRows?: number } | undefined)?.affectedRows);
}

export function generateSignature(payload: string, secret: string): string {
  return crypto
    .createHmac("sha256", secret)
    .update(payload)
    .digest("hex");
}

export function verifySignature(
  payload: string,
  signature: string,
  secret: string
): boolean {
  const expected = generateSignature(payload, secret);
  const sigBuf = Buffer.from(signature);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length) return false;
  return crypto.timingSafeEqual(sigBuf, expBuf);
}

export interface WebhookDeliveryResult {
  deliveryId: string;
  status: "success" | "failed";
  statusCode: number | null;
  response: string;
  retryCount: number;
}

export async function deliverWebhook(
  webhookId: string,
  eventType: string,
  payload: Record<string, any>,
  options: { force?: boolean } = {}
): Promise<WebhookDeliveryResult | null> {
  const db = await getDb();
  if (!db) return null;

  const webhook = await getWebhook(webhookId);
  if (!webhook || !webhook.isActive) return null;

  if (!options.force && !webhook.events.includes(eventType)) return null;

  const payloadStr = JSON.stringify({ event: eventType, data: payload, sentAt: new Date().toISOString() });
  const signature = generateSignature(payloadStr, webhook.secret);
  const deliveryId = `del_${crypto.randomBytes(8).toString("hex")}`;

  // Honor retryPolicy with capped exponential backoff so HTTP requests never hang indefinitely
  const maxRetries = Math.min(Math.max(0, webhook.retryPolicy?.maxRetries ?? 0), 3);
  const baseDelayMs = Math.min(Math.max(100, webhook.retryPolicy?.retryDelayMs ?? 250), 2000);
  const backoff = Math.min(Math.max(1, webhook.retryPolicy?.backoffMultiplier ?? 2), 3);

  let attempt = 0;
  let lastStatus: number | null = null;
  let lastResponse = "";
  let succeeded = false;

  for (attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const safeUrl = await assertSafeWebhookUrl(webhook.url);
      const response = await fetch(safeUrl.toString(), {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Webhook-Signature": signature,
          "X-Webhook-ID": webhookId,
          "X-Event-Type": eventType,
        },
        body: payloadStr,
        redirect: "manual",
        signal: AbortSignal.timeout(6000),
      });

      lastStatus = response.status;
      lastResponse = (await response.text()).slice(0, 4096);
      if (response.ok) {
        succeeded = true;
        break;
      }
      // Do not retry 4xx client errors except 429
      if (response.status >= 400 && response.status < 500 && response.status !== 429) {
        break;
      }
    } catch (error) {
      lastStatus = null;
      lastResponse = error instanceof Error ? error.message : "Unknown error";
      // Do not retry SSRF policy blocks
      if (/Webhook URLs|not permitted|blocked IP|Invalid webhook/i.test(lastResponse)) {
        break;
      }
    }

    if (attempt < maxRetries) {
      const delay = Math.min(baseDelayMs * Math.pow(backoff, attempt), 4000);
      await new Promise((r) => setTimeout(r, delay));
    }
  }

  const finalStatus: "success" | "failed" = succeeded ? "success" : "failed";
  const retryCount = Math.max(0, attempt - (succeeded ? 0 : 1));

  await db.insert(webhookDeliveries).values({
    deliveryId,
    webhookId: webhook.id,
    eventType,
    payload,
    status: finalStatus,
    statusCode: lastStatus,
    response: lastResponse,
    retryCount,
  });

  return {
    deliveryId,
    status: finalStatus,
    statusCode: lastStatus,
    response: lastResponse,
    retryCount,
  };
}

export async function testWebhook(webhookId: string): Promise<WebhookDeliveryResult> {
  const result = await deliverWebhook(
    webhookId,
    "webhook_test",
    {
      source: "SentinelFlow",
      message: "Live webhook connectivity test from SentinelFlow Webhook Management.",
      timestamp: new Date().toISOString(),
    },
    { force: true }
  );
  if (!result) {
    throw new Error("Webhook not found or inactive");
  }
  return result;
}

export async function getWebhookDeliveries(webhookId: string, limit = 50) {
  const db = await getDb();
  if (!db) return [];
  
  const webhook = await db
    .select()
    .from(webhooks)
    .where(eq(webhooks.webhookId, webhookId))
    .limit(1);

  if (!webhook.length) return [];

  return db
    .select()
    .from(webhookDeliveries)
    .where(eq(webhookDeliveries.webhookId, webhook[0].id))
    .limit(Math.min(Math.max(1, limit), 200))
    .orderBy(desc(webhookDeliveries.createdAt));
}
