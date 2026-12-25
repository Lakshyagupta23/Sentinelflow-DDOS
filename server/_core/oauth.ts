import { COOKIE_NAME } from "@shared/const";
import { parse as parseCookieHeader } from "cookie";
import type { Express, Request, Response } from "express";
import { randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import * as db from "../db";
import { getSessionCookieOptions } from "./cookies";
import { ENV } from "./env";
import { hashPassword, safeEqual, verifyPassword } from "./password";
import { DEFAULT_SESSION_MS, sanitizeUser, sdk } from "./sdk";

const OAUTH_STATE_COOKIE = "sf_oauth_state";
const RATE_WINDOW_MS = 15 * 60 * 1000;
const RATE_MAX_ATTEMPTS = 12;

const attempts = new Map<string, { count: number; resetAt: number }>();

function checkRateLimit(key: string): boolean {
  const now = Date.now();
  if (attempts.size > 1000) {
    for (const [k, v] of attempts) {
      if (now > v.resetAt) attempts.delete(k);
    }
  }
  const entry = attempts.get(key);
  if (!entry || now > entry.resetAt) {
    attempts.set(key, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return true;
  }
  if (entry.count >= RATE_MAX_ATTEMPTS) return false;
  entry.count += 1;
  return true;
}

function getClientIp(req: Request): string {
  const forwarded = req.headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.trim()) {
    return forwarded.split(",")[0].trim();
  }
  return req.socket.remoteAddress || "unknown";
}

function getBaseUrl(req: Request): string {
  if (ENV.appBaseUrl) return ENV.appBaseUrl.replace(/\/+$/, "");
  const protoHeader = req.headers["x-forwarded-proto"];
  const proto =
    typeof protoHeader === "string"
      ? protoHeader.split(",")[0].trim()
      : req.protocol || "http";
  const host = req.headers["x-forwarded-host"] || req.headers.host || "localhost:3000";
  return `${proto}://${Array.isArray(host) ? host[0] : host}`;
}

function isOriginAllowed(req: Request): boolean {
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

function readCookie(req: Request, name: string): string | undefined {
  if (!req.headers.cookie) return undefined;
  return parseCookieHeader(req.headers.cookie)[name];
}

async function issueSession(
  req: Request,
  res: Response,
  user: { openId: string; name: string | null }
) {
  const token = await sdk.createSessionToken(user.openId, {
    name: user.name || "Operator",
    expiresInMs: DEFAULT_SESSION_MS,
  });
  const cookieOptions = getSessionCookieOptions(req);
  res.cookie(COOKIE_NAME, token, { ...cookieOptions, maxAge: DEFAULT_SESSION_MS });
}

function setOAuthStateCookie(req: Request, res: Response, state: string) {
  const cookieOptions = getSessionCookieOptions(req);
  res.cookie(OAUTH_STATE_COOKIE, state, {
    ...cookieOptions,
    maxAge: 10 * 60 * 1000,
  });
}

function verifyOAuthState(req: Request, res: Response, stateParam: string | undefined): boolean {
  const stored = readCookie(req, OAUTH_STATE_COOKIE);
  const cookieOptions = getSessionCookieOptions(req);
  res.clearCookie(OAUTH_STATE_COOKIE, { ...cookieOptions, maxAge: -1 });
  if (!stored || !stateParam) return false;
  return safeEqual(stored, stateParam);
}

const registerSchema = z.object({
  name: z.string().trim().min(2, "Name must be at least 2 characters").max(80),
  email: z.string().trim().email("Enter a valid email address").max(320),
  password: z.string().min(8, "Password must be at least 8 characters").max(128),
});

const loginSchema = z.object({
  email: z.string().trim().email("Enter a valid email address").max(320),
  password: z.string().min(1, "Password is required").max(128),
});

export function registerOAuthRoutes(app: Express) {
  // Advertise which auth methods are configured on this deployment.
  app.get("/api/auth/providers", (_req: Request, res: Response) => {
    res.json({
      emailPassword: true,
      google: Boolean(ENV.googleClientId && ENV.googleClientSecret),
      github: Boolean(ENV.githubClientId && ENV.githubClientSecret),
    });
  });

  // Self-hosted email + password registration
  app.post("/api/auth/register", async (req: Request, res: Response) => {
    if (!isOriginAllowed(req)) {
      res.status(403).json({ error: "Cross-origin request rejected" });
      return;
    }

    const ip = getClientIp(req);
    if (!checkRateLimit(`reg:${ip}`)) {
      res.status(429).json({ error: "Too many attempts. Please wait and try again." });
      return;
    }

    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || "Invalid input" });
      return;
    }

    const email = parsed.data.email.toLowerCase();
    try {
      const existing = await db.getUserByEmail(email);
      if (existing) {
        res.status(409).json({ error: "An account with this email already exists." });
        return;
      }

      const openId = `local_${randomUUID()}`;
      const passwordHash = await hashPassword(parsed.data.password);

      await db.upsertUser({
        openId,
        name: parsed.data.name,
        email,
        passwordHash,
        loginMethod: "email",
        lastSignedIn: new Date(),
      });

      const created = await db.getUserByOpenId(openId);
      if (!created) {
        res.status(503).json({ error: "Database unavailable. Check DATABASE_URL configuration." });
        return;
      }

      await issueSession(req, res, created);
      res.status(201).json({ user: sanitizeUser(created) });
    } catch (error) {
      console.error("[Auth] Registration failed:", error);
      res.status(500).json({ error: "Unable to create account right now." });
    }
  });

  // Self-hosted email + password sign-in
  app.post("/api/auth/login", async (req: Request, res: Response) => {
    if (!isOriginAllowed(req)) {
      res.status(403).json({ error: "Cross-origin request rejected" });
      return;
    }

    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid email or password" });
      return;
    }

    const email = parsed.data.email.toLowerCase();
    const ip = getClientIp(req);
    if (!checkRateLimit(`login:${ip}:${email}`)) {
      res.status(429).json({ error: "Too many sign-in attempts. Please wait 15 minutes." });
      return;
    }

    try {
      const user = await db.getUserByEmail(email);
      // Dummy check keeps timing closer when email does not exist.
      const dummyHash = "scrypt:00000000000000000000000000000000:" + "0".repeat(128);
      const valid = await verifyPassword(parsed.data.password, user?.passwordHash ?? dummyHash);

      if (!user || !valid) {
        res.status(401).json({ error: "Invalid email or password" });
        return;
      }

      await db.upsertUser({
        openId: user.openId,
        lastSignedIn: new Date(),
      });

      await issueSession(req, res, user);
      res.json({ user: sanitizeUser(user) });
    } catch (error) {
      console.error("[Auth] Sign-in failed:", error);
      res.status(500).json({ error: "Unable to sign in right now." });
    }
  });

  // Sign out
  app.post("/api/auth/logout", (req: Request, res: Response) => {
    const cookieOptions = getSessionCookieOptions(req);
    res.clearCookie(COOKIE_NAME, { ...cookieOptions, maxAge: -1 });
    res.json({ success: true });
  });

  // Standard Google OAuth 2.0 (enabled when GOOGLE_CLIENT_ID / SECRET are configured)
  app.get("/api/auth/google", (req: Request, res: Response) => {
    if (!ENV.googleClientId || !ENV.googleClientSecret) {
      res.redirect(302, "/login?error=google_not_configured");
      return;
    }

    const state = randomBytes(24).toString("hex");
    setOAuthStateCookie(req, res, state);

    const redirectUri = `${getBaseUrl(req)}/api/auth/google/callback`;
    const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    authUrl.searchParams.set("client_id", ENV.googleClientId);
    authUrl.searchParams.set("redirect_uri", redirectUri);
    authUrl.searchParams.set("response_type", "code");
    authUrl.searchParams.set("scope", "openid email profile");
    authUrl.searchParams.set("state", state);
    authUrl.searchParams.set("prompt", "select_account");

    res.redirect(302, authUrl.toString());
  });

  app.get("/api/auth/google/callback", async (req: Request, res: Response) => {
    const code = typeof req.query.code === "string" ? req.query.code : undefined;
    const state = typeof req.query.state === "string" ? req.query.state : undefined;

    if (!code || !verifyOAuthState(req, res, state)) {
      res.redirect(302, "/login?error=invalid_oauth_state");
      return;
    }

    try {
      const redirectUri = `${getBaseUrl(req)}/api/auth/google/callback`;
      const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          code,
          client_id: ENV.googleClientId,
          client_secret: ENV.googleClientSecret,
          redirect_uri: redirectUri,
          grant_type: "authorization_code",
        }),
      });
      if (!tokenRes.ok) {
        res.redirect(302, "/login?error=google_token_failed");
        return;
      }

      const tokenData = (await tokenRes.json()) as { access_token?: string };
      if (!tokenData.access_token) {
        res.redirect(302, "/login?error=google_token_missing");
        return;
      }

      const profileRes = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
        headers: { Authorization: `Bearer ${tokenData.access_token}` },
      });
      if (!profileRes.ok) {
        res.redirect(302, "/login?error=google_profile_failed");
        return;
      }

      const profile = (await profileRes.json()) as {
        sub?: string;
        email?: string;
        email_verified?: boolean;
        name?: string;
      };
      if (!profile.sub || !profile.email || profile.email_verified === false) {
        res.redirect(302, "/login?error=google_unverified_email");
        return;
      }

      const openId = `google_${profile.sub}`;
      await db.upsertUser({
        openId,
        name: profile.name || profile.email.split("@")[0],
        email: profile.email.toLowerCase(),
        loginMethod: "google",
        lastSignedIn: new Date(),
      });

      const user = await db.getUserByOpenId(openId);
      if (!user) {
        res.redirect(302, "/login?error=db_unavailable");
        return;
      }

      await issueSession(req, res, user);
      res.redirect(302, "/dashboard");
    } catch (error) {
      console.error("[Auth] Google callback failed:", error);
      res.redirect(302, "/login?error=google_auth_error");
    }
  });

  // Standard GitHub OAuth 2.0 (enabled when GITHUB_CLIENT_ID / SECRET are configured)
  app.get("/api/auth/github", (req: Request, res: Response) => {
    if (!ENV.githubClientId || !ENV.githubClientSecret) {
      res.redirect(302, "/login?error=github_not_configured");
      return;
    }

    const state = randomBytes(24).toString("hex");
    setOAuthStateCookie(req, res, state);

    const redirectUri = `${getBaseUrl(req)}/api/auth/github/callback`;
    const authUrl = new URL("https://github.com/login/oauth/authorize");
    authUrl.searchParams.set("client_id", ENV.githubClientId);
    authUrl.searchParams.set("redirect_uri", redirectUri);
    authUrl.searchParams.set("scope", "read:user user:email");
    authUrl.searchParams.set("state", state);

    res.redirect(302, authUrl.toString());
  });

  app.get("/api/auth/github/callback", async (req: Request, res: Response) => {
    const code = typeof req.query.code === "string" ? req.query.code : undefined;
    const state = typeof req.query.state === "string" ? req.query.state : undefined;

    if (!code || !verifyOAuthState(req, res, state)) {
      res.redirect(302, "/login?error=invalid_oauth_state");
      return;
    }

    try {
      const redirectUri = `${getBaseUrl(req)}/api/auth/github/callback`;
      const tokenRes = await fetch("https://github.com/login/oauth/access_token", {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          client_id: ENV.githubClientId,
          client_secret: ENV.githubClientSecret,
          code,
          redirect_uri: redirectUri,
        }),
      });
      if (!tokenRes.ok) {
        res.redirect(302, "/login?error=github_token_failed");
        return;
      }

      const tokenData = (await tokenRes.json()) as { access_token?: string };
      if (!tokenData.access_token) {
        res.redirect(302, "/login?error=github_token_missing");
        return;
      }

      const headers = {
        Authorization: `Bearer ${tokenData.access_token}`,
        Accept: "application/vnd.github+json",
      };

      const profileRes = await fetch("https://api.github.com/user", { headers });
      if (!profileRes.ok) {
        res.redirect(302, "/login?error=github_profile_failed");
        return;
      }

      const profile = (await profileRes.json()) as {
        id?: number;
        name?: string | null;
        login?: string;
        email?: string | null;
      };

      let email = profile.email ?? null;
      if (!email) {
        const emailsRes = await fetch("https://api.github.com/user/emails", { headers });
        if (emailsRes.ok) {
          const emails = (await emailsRes.json()) as Array<{
            email: string;
            primary: boolean;
            verified: boolean;
          }>;
          const primary = emails.find((e) => e.primary && e.verified) ?? emails.find((e) => e.verified);
          email = primary?.email ?? null;
        }
      }

      if (!profile.id || !email) {
        res.redirect(302, "/login?error=github_unverified_email");
        return;
      }

      const openId = `github_${profile.id}`;
      await db.upsertUser({
        openId,
        name: profile.name || profile.login || "GitHub User",
        email: email.toLowerCase(),
        loginMethod: "github",
        lastSignedIn: new Date(),
      });

      const user = await db.getUserByOpenId(openId);
      if (!user) {
        res.redirect(302, "/login?error=db_unavailable");
        return;
      }

      await issueSession(req, res, user);
      res.redirect(302, "/dashboard");
    } catch (error) {
      console.error("[Auth] GitHub callback failed:", error);
      res.redirect(302, "/login?error=github_auth_error");
    }
  });
}

export const registerAuthRoutes = registerOAuthRoutes;
