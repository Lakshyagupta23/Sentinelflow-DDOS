import "dotenv/config";
import express from "express";
import { createServer } from "http";
import net from "net";
import { z } from "zod";
import { nanoid } from "nanoid";
import { eq, and } from "drizzle-orm";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { registerAuthRoutes } from "./oauth";
import { appRouter } from "../routers";
import { createContext } from "./context";
import { serveStatic, setupVite } from "./vite";
import { openApiSpec } from "../openapi";
import { getSwaggerUIHtml, getReDocHtml } from "../swagger-ui";
import { realtimeServer } from "../websocket";
import { startAnomalyDetector, stopAnomalyDetector } from "../monitoring/anomaly-detector";
import { RateLimiter, getClientIp as getHeaderClientIp } from "../middleware/rate-limit";
import { ENV } from "./env";
import { safeEqual } from "./password";
import * as db from "../db";
import { executePlaybook } from "../playbook-engine-db";
import { integrationManager } from "../integrations/manager";
import { playbooks, playbookAutomations } from "../../drizzle/schema";

const telemetryPayloadSchema = z
  .object({
    trafficVolume: z.number().min(0).max(1_000_000),
    requestRate: z.number().min(0).max(100_000_000),
    tcp_syn_ratio: z.number().min(0).max(1),
    udp_ratio: z.number().min(0).max(1),
    http_ratio: z.number().min(0).max(1),
    ip_entropy: z.number().min(0).max(32),
    sourceIp: z.string().max(45).optional(),
    destinationUrl: z.string().max(512).optional(),
    sourceCountry: z.string().length(2).optional(),
    organizationId: z.number().int().positive().default(1),
  })
  .refine((d) => d.tcp_syn_ratio + d.udp_ratio + d.http_ratio <= 1.01, {
    message: "Protocol ratios (tcp_syn_ratio + udp_ratio + http_ratio) must sum to <= 1.0",
  });

const ingestLimiter = new RateLimiter({ windowMs: 60_000, maxRequests: 60 });
const trpcLimiter = new RateLimiter({ windowMs: 60_000, maxRequests: 300 });

function isPortAvailable(port: number): Promise<boolean> {
  return new Promise(resolve => {
    const server = net.createServer();
    server.listen(port, () => {
      server.close(() => resolve(true));
    });
    server.on("error", () => resolve(false));
  });
}

async function findAvailablePort(startPort: number = 3000): Promise<number> {
  for (let port = startPort; port < startPort + 20; port++) {
    if (await isPortAvailable(port)) {
      return port;
    }
  }
  throw new Error(`No available port found starting from ${startPort}`);
}

async function startServer() {
  const app = express();
  const server = createServer(app);
  app.disable("x-powered-by");

  // Baseline security headers
  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    if (ENV.isProduction) {
      res.setHeader("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
    }
    next();
  });

  app.use(express.json({ limit: "1mb" }));
  app.use(express.urlencoded({ limit: "1mb", extended: true }));
  registerAuthRoutes(app);

  // Real platform health endpoint (cached 15s, DB + ML service status, no secrets)
  app.get("/api/health", async (_req, res) => {
    const status = await db.getPublicPlatformStatus();
    res.status(status.dbConnected ? 200 : 503).json(status);
  });

  // Real authenticated telemetry ingestion endpoint (scores via ML, persists to DB, broadcasts WS, triggers playbooks & integrations)
  app.post("/api/ingest/telemetry", async (req, res) => {
    const clientIp = getHeaderClientIp(req.headers) || req.socket.remoteAddress || "unknown";
    const limitCheck = await ingestLimiter.isAllowed(clientIp, "/api/ingest/telemetry");
    if (!limitCheck.allowed) {
      res.status(429).json({ error: "Rate limit exceeded" });
      return;
    }

    const expectedKey = (ENV.ingestApiKey || ENV.mlApiKey || "").trim();
    if (!expectedKey) {
      res.status(503).json({ error: "INGEST_API_KEY (or ML_API_KEY) must be configured." });
      return;
    }

    const headerKey = (req.headers["x-api-key"] as string | undefined)?.trim() || "";
    const authHeader = (req.headers.authorization || "").trim();
    const bearerKey = authHeader.toLowerCase().startsWith("bearer ") ? authHeader.slice(7).trim() : "";
    const provided = headerKey || bearerKey;
    if (!provided || !safeEqual(provided, expectedKey)) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }

    const parsed = telemetryPayloadSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid telemetry payload", issues: parsed.error.issues });
      return;
    }

    const t = parsed.data;
    const protocols = {
      http: Math.round(t.http_ratio * 100),
      https: Math.max(0, Math.round((1 - t.http_ratio - t.tcp_syn_ratio - t.udp_ratio) * 100)),
      tcp_syn: Math.round(t.tcp_syn_ratio * 100),
      udp: Math.round(t.udp_ratio * 100),
    };

    try {
      await db.createTrafficMetric({
        timestamp: new Date(),
        trafficVolume: t.trafficVolume.toFixed(2),
        requestRate: Math.round(t.requestRate).toString(),
        protocolBreakdown: protocols as any,
        sourceCountry: t.sourceCountry ?? "XX",
      });

      let prediction: { anomaly: boolean; score: number } | null = null;
      try {
        const mlHeaders: Record<string, string> = { "Content-Type": "application/json" };
        if (ENV.mlApiKey) mlHeaders["X-API-Key"] = ENV.mlApiKey;
        const mlRes = await fetch(`${ENV.mlServiceUrl.replace(/\/$/, "")}/predict`, {
          method: "POST",
          headers: mlHeaders,
          body: JSON.stringify({
            trafficVolume: t.trafficVolume,
            requestRate: t.requestRate,
            tcp_syn_ratio: t.tcp_syn_ratio,
            udp_ratio: t.udp_ratio,
            http_ratio: t.http_ratio,
            ip_entropy: t.ip_entropy,
          }),
          signal: AbortSignal.timeout(5000),
        });
        if (mlRes.ok) {
          prediction = (await mlRes.json()) as { anomaly: boolean; score: number };
        }
      } catch {
        prediction = null;
      }

      realtimeServer.broadcastMetricsUpdate(t.organizationId, {
        timestamp: new Date().toISOString(),
        trafficVolume: Number(t.trafficVolume.toFixed(2)),
        requestRate: Math.round(t.requestRate),
        protocolBreakdown: protocols,
        sourceCountry: t.sourceCountry ?? "XX",
        simulated: false,
      });

      let createdAttackId: string | null = null;
      let integrationResults: unknown[] = [];

      if (prediction?.anomaly) {
        createdAttackId = `atk_${nanoid(10)}`;
        const attackType = t.trafficVolume > 50
          ? "volumetric"
          : t.tcp_syn_ratio > 0.4 || t.udp_ratio > 0.4
            ? "protocol"
            : "application_layer";
        const severity: "low" | "medium" | "high" | "critical" =
          prediction.score > 0.9 ? "critical" : prediction.score > 0.75 ? "high" : prediction.score > 0.5 ? "medium" : "low";

        const attackInsert = await db.createAttack({
          attackId: createdAttackId,
          type: attackType,
          severity,
          status: "ongoing",
          sourceIp: t.sourceIp ?? "unknown",
          destinationUrl: t.destinationUrl ?? "ingested-telemetry",
          peakTraffic: t.trafficVolume.toFixed(2),
          startTime: new Date(),
        });
        const insertedRow = Array.isArray(attackInsert) ? attackInsert[0] : attackInsert;
        const attackDbId = (insertedRow as { insertId?: number } | undefined)?.insertId;

        const alertId = `alrt_${nanoid(10)}`;
        const alertPayload = {
          alertId,
          type: "attack_detected" as const,
          severity,
          message: `ML detected ${attackType} anomaly (score ${(prediction.score * 100).toFixed(1)}%).`,
          attackId: attackDbId ? Number(attackDbId) : undefined,
          isRead: false,
        };
        await db.createAlert(alertPayload);
        realtimeServer.broadcastAlert(t.organizationId, { ...alertPayload, createdAt: new Date().toISOString() });
        realtimeServer.broadcastAttackUpdate(t.organizationId, {
          attackId: createdAttackId,
          type: attackType,
          severity,
          status: "ongoing",
          sourceIp: t.sourceIp ?? "unknown",
          destinationUrl: t.destinationUrl ?? "ingested-telemetry",
          peakTraffic: t.trafficVolume.toFixed(2),
          startTime: new Date().toISOString(),
        });

        integrationResults = await integrationManager.notifyAttack({
          attackId: createdAttackId,
          type: attackType,
          severity,
          sourceIp: t.sourceIp ?? "unknown",
          targetIp: t.destinationUrl ?? "ingested-telemetry",
          packetRate: t.requestRate,
          trafficVolume: t.trafficVolume,
          startTime: new Date().toISOString(),
        });

        const database = await db.getDb();
        if (database) {
          const autoPlaybooks = await database
            .select({ playbookId: playbooks.playbookId, trigger: playbookAutomations.trigger })
            .from(playbooks)
            .innerJoin(playbookAutomations, eq(playbooks.id, playbookAutomations.playbookId))
            .where(and(eq(playbooks.organizationId, t.organizationId), eq(playbooks.isActive, true)));

          for (const pb of autoPlaybooks) {
            if ((pb.trigger as any)?.type === "attack_detected") {
              await executePlaybook(pb.playbookId, createdAttackId, {
                attackId: createdAttackId,
                type: attackType,
                severity,
                sourceIp: t.sourceIp,
                destinationUrl: t.destinationUrl,
                trafficVolume: t.trafficVolume,
                requestRate: t.requestRate,
              }).catch((err) => {
                console.error(`[Ingest] Playbook ${pb.playbookId} failed:`, err);
              });
            }
          }
        }
      }

      res.status(201).json({
        ok: true,
        prediction: prediction ?? { status: "ml_unavailable" },
        attackId: createdAttackId,
        integrations: integrationResults,
      });
    } catch (error) {
      console.error("[Ingest] Failed to process telemetry:", error);
      res.status(500).json({ error: "Telemetry ingestion failed" });
    }
  });

  // OpenAPI/Swagger documentation
  app.get("/api/openapi.json", (_req, res) => {
    res.json(openApiSpec);
  });

  app.get("/api/docs", (_req, res) => {
    res.set("Content-Type", "text/html");
    res.send(getSwaggerUIHtml("/api/openapi.json"));
  });

  app.get("/api/redoc", (_req, res) => {
    res.set("Content-Type", "text/html");
    res.send(getReDocHtml("/api/openapi.json"));
  });

  // tRPC API with rate limiting
  app.use(
    "/api/trpc",
    async (req, res, next) => {
      const clientIp = getHeaderClientIp(req.headers) || req.socket.remoteAddress || "unknown";
      const limitCheck = await trpcLimiter.isAllowed(clientIp, "/api/trpc");
      if (!limitCheck.allowed) {
        res.status(429).json({ error: "Too many API requests" });
        return;
      }
      next();
    },
    createExpressMiddleware({
      router: appRouter,
      createContext,
    })
  );

  // Return JSON 404 for unknown /api/* routes instead of falling through to the React SPA
  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "API route not found" });
  });

  // Initialize WebSocket server
  realtimeServer.initialize(server);
  if (process.env.NODE_ENV !== "production") {
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }

  // Global JSON error handler (handles malformed JSON without leaking stack traces)
  app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    if (err?.type === "entity.parse.failed") {
      res.status(400).json({ error: "Invalid JSON payload" });
      return;
    }
    console.error("[Server] Unhandled Express error:", err);
    if (!res.headersSent) {
      res.status(err?.status && Number.isInteger(err.status) ? err.status : 500).json({
        error: "Internal server error",
      });
    }
  });

  const preferredPort = parseInt(process.env.PORT || "3000");
  const port = await findAvailablePort(preferredPort);
  if (port !== preferredPort) {
    console.log(`Port ${preferredPort} is busy, using port ${port} instead`);
  }

  server.listen(port, () => {
    console.log(`Server running on http://localhost:${port}/`);
    console.log(`API Documentation available at:`);
    console.log(`  - Swagger UI: http://localhost:${port}/api/docs`);
    console.log(`  - ReDoc: http://localhost:${port}/api/redoc`);
    console.log(`  - OpenAPI JSON: http://localhost:${port}/api/openapi.json`);
    console.log(`  - Health: http://localhost:${port}/api/health`);
    console.log(`  - Telemetry Ingest: POST http://localhost:${port}/api/ingest/telemetry`);
    console.log(`  - WebSocket: ws://localhost:${port}/api/ws`);
    startAnomalyDetector();
  });
}

startServer().catch(console.error);

process.on("SIGTERM", () => {
  console.log("SIGTERM received, shutting down gracefully...");
  stopAnomalyDetector();
  realtimeServer.shutdown();
  process.exit(0);
});

process.on("SIGINT", () => {
  console.log("SIGINT received, shutting down gracefully...");
  stopAnomalyDetector();
  realtimeServer.shutdown();
  process.exit(0);
});
