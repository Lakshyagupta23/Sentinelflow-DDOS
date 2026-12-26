import dns from "node:dns/promises";
import net from "node:net";

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    a >= 224
  );
}

function isPrivateIpv6(ip: string): boolean {
  const norm = ip.toLowerCase();
  if (norm === "::" || norm === "::1") return true;
  if (norm.startsWith("fc") || norm.startsWith("fd") || norm.startsWith("fe80")) return true;
  if (norm.startsWith("::ffff:")) {
    return isPrivateIpv4(norm.slice(7));
  }
  return false;
}

export function isBlockedIp(address: string): boolean {
  const kind = net.isIP(address);
  if (kind === 4) return isPrivateIpv4(address);
  if (kind === 6) return isPrivateIpv6(address);
  return true;
}

/**
 * Validates outbound webhook URLs against SSRF (scheme, loopback, private, link-local, metadata IPs).
 */
export async function assertSafeWebhookUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error("Invalid webhook URL");
  }

  if (parsed.protocol !== "https:") {
    throw new Error("Webhook URLs must use https://");
  }
  if (parsed.username || parsed.password) {
    throw new Error("Webhook URLs must not contain embedded credentials");
  }

  const hostname = parsed.hostname.toLowerCase();
  if (hostname === "localhost" || hostname.endsWith(".local") || hostname.endsWith(".internal")) {
    throw new Error("Webhook destination is not permitted");
  }

  if (net.isIP(hostname)) {
    if (isBlockedIp(hostname)) {
      throw new Error("Webhook destination IP is not permitted");
    }
    return parsed;
  }

  const records = await dns.lookup(hostname, { all: true });
  if (!records.length || records.some((r) => isBlockedIp(r.address))) {
    throw new Error("Webhook destination resolves to a blocked IP");
  }

  return parsed;
}

/**
 * SSRF-safe outbound HTTPS fetch with manual redirect re-validation, timeout, and 4 KB response cap.
 */
export async function safeOutboundFetch(
  rawUrl: string,
  init: RequestInit,
  options: { timeoutMs?: number; maxRedirects?: number; maxResponseBytes?: number } = {}
): Promise<{ status: number; ok: boolean; text: string }> {
  const timeoutMs = options.timeoutMs ?? 8000;
  const maxRedirects = options.maxRedirects ?? 2;
  const maxResponseBytes = options.maxResponseBytes ?? 4096;

  let currentUrl = (await assertSafeWebhookUrl(rawUrl)).toString();
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const res = await fetch(currentUrl, {
      ...init,
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      if (!loc) {
        return { status: res.status, ok: false, text: "Redirect without Location header" };
      }
      if (hop === maxRedirects) {
        return { status: res.status, ok: false, text: "Too many redirects" };
      }
      const nextUrl = new URL(loc, currentUrl).toString();
      currentUrl = (await assertSafeWebhookUrl(nextUrl)).toString();
      continue;
    }

    const rawText = await res.text();
    return {
      status: res.status,
      ok: res.ok,
      text: rawText.slice(0, maxResponseBytes),
    };
  }

  throw new Error("Outbound request exceeded redirect limit");
}
