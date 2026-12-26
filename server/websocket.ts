import { WebSocketServer, WebSocket } from "ws";
import type { IncomingMessage, Server as HTTPServer } from "http";
import { parse as parseCookieHeader } from "cookie";
import { nanoid } from "nanoid";
import { COOKIE_NAME } from "@shared/const";
import { sdk } from "./_core/sdk";
import * as db from "./db";
import { getMetricsCollector } from "./monitoring/metrics";

interface WebSocketClient {
  id: string;
  ws: WebSocket;
  userId: number;
  organizationId: number;
  subscriptions: Set<string>;
  isAlive: boolean;
}

const ALLOWED_CHANNELS = new Set(["attacks", "metrics", "alerts", "notifications"]);

function isUpgradeOriginAllowed(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const originHost = new URL(origin).host;
    const reqHost = req.headers["x-forwarded-host"] || req.headers.host;
    const expected = Array.isArray(reqHost) ? reqHost[0] : reqHost;
    return Boolean(expected && originHost === expected);
  } catch {
    return false;
  }
}

class RealtimeServer {
  private wss: WebSocketServer | null = null;
  private clients = new Map<string, WebSocketClient>();
  private heartbeatInterval: NodeJS.Timeout | null = null;

  initialize(server: HTTPServer) {
    this.wss = new WebSocketServer({
      server,
      path: "/api/ws",
      maxPayload: 64 * 1024,
      verifyClient: ({ req }, done) => {
        if (!isUpgradeOriginAllowed(req)) {
          done(false, 403, "Cross-origin WebSocket rejected");
          return;
        }
        done(true);
      },
    });

    this.wss.on("connection", (ws: WebSocket, req: IncomingMessage) => {
      void this.handleConnection(ws, req);
    });

    this.heartbeatInterval = setInterval(() => {
      this.clients.forEach((client, id) => {
        if (!client.isAlive) {
          client.ws.terminate();
          this.clients.delete(id);
          return;
        }
        client.isAlive = false;
        try {
          client.ws.ping();
        } catch {
          this.clients.delete(id);
        }
      });
    }, 30000);
    this.heartbeatInterval.unref?.();
  }

  private async handleConnection(ws: WebSocket, req: IncomingMessage) {
    const clientId = nanoid();

    // Authenticate exclusively from the HttpOnly JWT session cookie (never trust client-sent IDs).
    const cookies = req.headers.cookie ? parseCookieHeader(req.headers.cookie) : {};
    const session = await sdk.verifySession(cookies[COOKIE_NAME]);
    if (!session) {
      ws.send(JSON.stringify({ type: "error", message: "Authentication required" }));
      ws.close(1008, "Unauthorized");
      return;
    }

    const user = await db.getUserByOpenId(session.openId);
    if (!user) {
      ws.send(JSON.stringify({ type: "error", message: "User not found" }));
      ws.close(1008, "Unauthorized");
      return;
    }

    const client: WebSocketClient = {
      id: clientId,
      ws,
      userId: user.id,
      organizationId: user.organizationId ?? 1,
      subscriptions: new Set(),
      isAlive: true,
    };
    this.clients.set(clientId, client);
    getMetricsCollector().recordWsConnection(true);

    ws.on("message", (raw: Buffer | string) => {
      try {
        const message = JSON.parse(raw.toString());

        // Accept legacy "auth" message as a verified ack without trusting client userId/orgId.
        if (message.type === "auth") {
          ws.send(
            JSON.stringify({
              type: "auth_success",
              clientId,
              message: "Connected to real-time server",
            })
          );
          return;
        }

        if (message.type === "subscribe") {
          if (typeof message.channel === "string" && ALLOWED_CHANNELS.has(message.channel)) {
            client.subscriptions.add(message.channel);
            ws.send(
              JSON.stringify({
                type: "subscription_confirmed",
                channel: message.channel,
              })
            );
          } else {
            ws.send(JSON.stringify({ type: "error", message: "Unknown channel" }));
          }
          return;
        }

        if (message.type === "unsubscribe") {
          if (typeof message.channel === "string") {
            client.subscriptions.delete(message.channel);
            ws.send(
              JSON.stringify({
                type: "unsubscription_confirmed",
                channel: message.channel,
              })
            );
          }
          return;
        }

        if (message.type === "ping") {
          ws.send(JSON.stringify({ type: "pong" }));
        }
      } catch {
        ws.send(JSON.stringify({ type: "error", message: "Invalid message format" }));
      }
    });

    ws.on("pong", () => {
      const existing = this.clients.get(clientId);
      if (existing) existing.isAlive = true;
    });

    ws.on("close", () => {
      if (this.clients.delete(clientId)) {
        getMetricsCollector().recordWsConnection(false);
      }
    });

    ws.on("error", () => {
      if (this.clients.delete(clientId)) {
        getMetricsCollector().recordWsConnection(false);
      }
    });
  }

  private safeSend(ws: WebSocket, message: string) {
    if (ws.readyState !== WebSocket.OPEN) return;
    try {
      ws.send(message);
    } catch {
      // Ignore send races on sockets transitioning to closed
    }
  }

  broadcastAttackUpdate(organizationId: number, attack: unknown) {
    const message = JSON.stringify({
      type: "attack_update",
      data: attack,
      timestamp: new Date().toISOString(),
    });

    this.clients.forEach((client) => {
      if (
        client.organizationId === organizationId &&
        client.subscriptions.has("attacks")
      ) {
        this.safeSend(client.ws, message);
      }
    });
  }

  broadcastMetricsUpdate(organizationId: number, metrics: unknown) {
    const message = JSON.stringify({
      type: "metrics_update",
      data: metrics,
      timestamp: new Date().toISOString(),
    });

    this.clients.forEach((client) => {
      if (
        client.organizationId === organizationId &&
        client.subscriptions.has("metrics")
      ) {
        this.safeSend(client.ws, message);
      }
    });
  }

  sendNotificationToUser(userId: number, organizationId: number, notification: unknown) {
    const message = JSON.stringify({
      type: "notification",
      data: notification,
      timestamp: new Date().toISOString(),
    });

    this.clients.forEach((client) => {
      if (
        client.userId === userId &&
        client.organizationId === organizationId &&
        client.subscriptions.has("notifications")
      ) {
        this.safeSend(client.ws, message);
      }
    });
  }

  broadcastAlert(organizationId: number, alert: unknown) {
    const message = JSON.stringify({
      type: "alert",
      data: alert,
      timestamp: new Date().toISOString(),
    });

    this.clients.forEach((client) => {
      if (
        client.organizationId === organizationId &&
        client.subscriptions.has("alerts")
      ) {
        this.safeSend(client.ws, message);
      }
    });
  }

  getConnectionCount(organizationId: number): number {
    let count = 0;
    this.clients.forEach((client) => {
      if (client.organizationId === organizationId) count++;
    });
    return count;
  }

  shutdown() {
    if (this.heartbeatInterval) {
      clearInterval(this.heartbeatInterval);
      this.heartbeatInterval = null;
    }
    this.clients.forEach((client) => client.ws.close());
    this.clients.clear();
    if (this.wss) {
      this.wss.close();
      this.wss = null;
    }
  }
}

export const realtimeServer = new RealtimeServer();
