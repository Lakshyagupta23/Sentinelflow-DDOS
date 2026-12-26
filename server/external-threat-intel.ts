import { cache } from "./cache";

/**
 * External Threat Intelligence Service
 * Integrates with AlienVault OTX, Shodan, and other public threat feeds
 */

interface ThreatIntelResult {
  ip: string;
  reputation: "malicious" | "suspicious" | "clean";
  threatLevel: "critical" | "high" | "medium" | "low";
  threatType: string | null;
  threatActor: string | null;
  knownBotnets: string[];
  lastSeen: string;
  sources: string[];
}

// Cache threat intel results for 24 hours
const CACHE_TTL = 24 * 60 * 60 * 1000;

/**
 * Query AlienVault OTX for IP reputation
 * https://otx.alienvault.com/api
 */
export async function queryAlienVaultOTX(ip: string): Promise<Partial<ThreatIntelResult> | null> {
  const apiKey = process.env.ALIENVAULT_OTX_API_KEY?.trim();
  if (!apiKey) return null;
  try {
    // Check cache first
    const cacheKey = `otx:${ip}`;
    const cached = cache.get(cacheKey);
    if (cached) return cached;

    // AlienVault OTX API endpoint
    const response = await fetch(`https://otx.alienvault.com/api/v1/indicators/IPv4/${encodeURIComponent(ip)}/general`, {
      headers: {
        "X-OTX-API-KEY": apiKey,
      },
      signal: AbortSignal.timeout(8000),
    });

    if (!response.ok) {
      console.warn(`[OTX] Failed to query IP ${ip}: ${response.status}`);
      return null;
    }

    const data = await response.json();

    // Parse real OTX /indicators/IPv4/{ip}/general response (pulse_info, not top-level reputation)
    const pulseInfo = data?.pulse_info ?? {};
    const pulses: Array<Record<string, any>> = Array.isArray(pulseInfo.pulses) ? pulseInfo.pulses : [];
    const pulseCount = Number(pulseInfo.count) || pulses.length;

    const tags = Array.from(
      new Set(
        pulses
          .flatMap((p) => (Array.isArray(p?.tags) ? p.tags : []))
          .filter((t): t is string => typeof t === "string" && t.trim().length > 0)
      )
    );
    const malwareFamilies = Array.from(
      new Set(
        pulses
          .flatMap((p) => (Array.isArray(p?.malware_families) ? p.malware_families : []))
          .map((m) => (typeof m === "string" ? m : m?.display_name || m?.id || ""))
          .filter((m): m is string => m.trim().length > 0)
      )
    );
    const adversary =
      pulses.find((p) => typeof p?.adversary === "string" && p.adversary.trim().length > 0)?.adversary ??
      null;

    const result: Partial<ThreatIntelResult> = {
      ip,
      reputation: pulseCount >= 5 ? "malicious" : pulseCount >= 1 ? "suspicious" : "clean",
      threatLevel:
        pulseCount >= 10 ? "critical" : pulseCount >= 5 ? "high" : pulseCount >= 2 ? "medium" : "low",
      threatType: tags.length > 0 ? tags.slice(0, 3).join(", ") : pulseCount > 0 ? `${pulseCount} OTX pulse(s)` : null,
      threatActor: adversary,
      knownBotnets: malwareFamilies,
      lastSeen: new Date().toISOString(),
      sources: ["AlienVault OTX"],
    };

    // Cache the result
    cache.set(cacheKey, result, CACHE_TTL);
    return result;
  } catch (error) {
    console.error("[OTX] Error querying AlienVault OTX:", error);
    return null;
  }
}

/**
 * Query Shodan for IP information
 * https://www.shodan.io/api
 */
export async function queryShodan(ip: string): Promise<Partial<ThreatIntelResult> | null> {
  const apiKey = process.env.SHODAN_API_KEY?.trim();
  if (!apiKey) return null;
  try {
    const cacheKey = `shodan:${ip}`;
    const cached = cache.get(cacheKey);
    if (cached) return cached;

    const response = await fetch(`https://api.shodan.io/shodan/host/${encodeURIComponent(ip)}?key=${encodeURIComponent(apiKey)}`, {
      headers: {
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(8000),
    });

    if (!response.ok) {
      console.warn(`[Shodan] Failed to query IP ${ip}: ${response.status}`);
      return null;
    }

    const data = await response.json();

    // Parse Shodan response
    const result: Partial<ThreatIntelResult> = {
      ip,
      threatType: data.vulns ? `${data.vulns.length} vulnerabilities` : "Unknown",
      sources: ["Shodan"],
    };

    cache.set(cacheKey, result, CACHE_TTL);
    return result;
  } catch (error) {
    console.error("[Shodan] Error querying Shodan:", error);
    return null;
  }
}

/**
 * Query AbuseIPDB for IP abuse reports
 * https://docs.abuseipdb.com/#check-endpoint
 */
export async function queryAbuseIPDB(ip: string): Promise<Partial<ThreatIntelResult> | null> {
  const apiKey = process.env.ABUSEIPDB_API_KEY?.trim();
  if (!apiKey) return null;
  try {
    const cacheKey = `abuseipdb:${ip}`;
    const cached = cache.get(cacheKey);
    if (cached) return cached;

    const params = new URLSearchParams({
      ipAddress: ip,
      maxAgeInDays: "90",
    });
    const response = await fetch(`https://api.abuseipdb.com/api/v2/check?${params.toString()}`, {
      method: "GET",
      headers: {
        Key: apiKey,
        Accept: "application/json",
      },
      signal: AbortSignal.timeout(8000),
    });

    if (!response.ok) {
      console.warn(`[AbuseIPDB] Failed to query IP ${ip}: ${response.status}`);
      return null;
    }

    const data = await response.json();
    const abuseData = data?.data;
    if (!abuseData) {
      console.warn(`[AbuseIPDB] Unexpected response payload for IP ${ip}`);
      return null;
    }

    // Parse AbuseIPDB response
    const abuseScore = Number(abuseData.abuseConfidenceScore) || 0;
    const result: Partial<ThreatIntelResult> = {
      ip,
      reputation: abuseScore > 75 ? "malicious" : abuseScore > 25 ? "suspicious" : "clean",
      threatLevel: abuseScore > 75 ? "critical" : abuseScore > 50 ? "high" : abuseScore > 25 ? "medium" : "low",
      threatType: abuseData.usageType || null,
      lastSeen: abuseData.lastReportedAt || new Date().toISOString(),
      sources: ["AbuseIPDB"],
    };

    cache.set(cacheKey, result, CACHE_TTL);
    return result;
  } catch (error) {
    console.error("[AbuseIPDB] Error querying AbuseIPDB:", error);
    return null;
  }
}

/**
 * Lightweight live connectivity check for threat-intelligence API keys.
 * Never includes API key values in returned details.
 */
export async function verifyThreatIntelProvider(
  provider: "abuseipdb" | "otx" | "shodan"
): Promise<{ ok: boolean; detail: string }> {
  try {
    if (provider === "abuseipdb") {
      const apiKey = process.env.ABUSEIPDB_API_KEY?.trim();
      if (!apiKey) return { ok: false, detail: "Missing ABUSEIPDB_API_KEY" };

      const params = new URLSearchParams({ ipAddress: "8.8.8.8", maxAgeInDays: "90" });
      const res = await fetch(`https://api.abuseipdb.com/api/v2/check?${params.toString()}`, {
        method: "GET",
        headers: { Key: apiKey, Accept: "application/json" },
        signal: AbortSignal.timeout(8000),
      });

      if (!res.ok) {
        return { ok: false, detail: `AbuseIPDB API returned HTTP ${res.status}` };
      }
      const payload = await res.json();
      const score = payload?.data?.abuseConfidenceScore;
      const usage = payload?.data?.usageType || "unknown usage";
      return {
        ok: true,
        detail: `Authenticated to AbuseIPDB v2 (8.8.8.8 confidence: ${score ?? "n/a"}%, ${usage})`,
      };
    }

    if (provider === "otx") {
      const apiKey = process.env.ALIENVAULT_OTX_API_KEY?.trim();
      if (!apiKey) return { ok: false, detail: "Missing ALIENVAULT_OTX_API_KEY" };

      const res = await fetch("https://otx.alienvault.com/api/v1/user/me", {
        method: "GET",
        headers: { "X-OTX-API-KEY": apiKey, Accept: "application/json" },
        signal: AbortSignal.timeout(8000),
      });

      if (!res.ok) {
        return { ok: false, detail: `AlienVault OTX API returned HTTP ${res.status}` };
      }
      const payload = await res.json();
      return {
        ok: true,
        detail: `Authenticated to AlienVault OTX (${payload?.username || "account verified"})`,
      };
    }

    const apiKey = process.env.SHODAN_API_KEY?.trim();
    if (!apiKey) return { ok: false, detail: "Missing SHODAN_API_KEY" };

    const res = await fetch(`https://api.shodan.io/api-info?key=${encodeURIComponent(apiKey)}`, {
      method: "GET",
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(8000),
    });

    if (!res.ok) {
      return { ok: false, detail: `Shodan API returned HTTP ${res.status}` };
    }
    const payload = await res.json();
    return {
      ok: true,
      detail: `Authenticated to Shodan (plan: ${payload?.plan || "unknown"}, credits: ${payload?.query_credits ?? "n/a"})`,
    };
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err);
    const key =
      provider === "abuseipdb"
        ? process.env.ABUSEIPDB_API_KEY?.trim()
        : provider === "otx"
          ? process.env.ALIENVAULT_OTX_API_KEY?.trim()
          : process.env.SHODAN_API_KEY?.trim();
    const sanitized = key ? raw.split(key).join("[REDACTED]") : raw;
    return { ok: false, detail: sanitized };
  }
}

/**
 * Aggregate threat intelligence from multiple sources
 */
export async function enrichThreatIntelligence(ip: string): Promise<ThreatIntelResult> {
  const results: Partial<ThreatIntelResult>[] = [];

  // Query all available sources in parallel
  const [otx, shodan, abuseipdb] = await Promise.all([
    queryAlienVaultOTX(ip),
    queryShodan(ip),
    queryAbuseIPDB(ip),
  ]);

  if (otx) results.push(otx);
  if (shodan) results.push(shodan);
  if (abuseipdb) results.push(abuseipdb);

  // Never fabricate malicious threat intelligence when external feeds are unconfigured or unreachable.
  if (results.length === 0) {
    return {
      ip,
      reputation: "clean",
      threatLevel: "low",
      threatType: null,
      threatActor: null,
      knownBotnets: [],
      lastSeen: new Date().toISOString(),
      sources: ["unconfigured"],
    };
  }

  // Aggregate results
  const aggregated: ThreatIntelResult = {
    ip,
    reputation: results.some((r) => r.reputation === "malicious")
      ? "malicious"
      : results.some((r) => r.reputation === "suspicious")
        ? "suspicious"
        : "clean",
    threatLevel: results.some((r) => r.threatLevel === "critical")
      ? "critical"
      : results.some((r) => r.threatLevel === "high")
        ? "high"
        : results.some((r) => r.threatLevel === "medium")
          ? "medium"
          : "low",
    threatType: results.find((r) => r.threatType)?.threatType || null,
    threatActor: results.find((r) => r.threatActor)?.threatActor || null,
    knownBotnets: Array.from(new Set(results.flatMap((r) => r.knownBotnets || []))),
    lastSeen: new Date().toISOString(),
    sources: Array.from(new Set(results.flatMap((r) => r.sources || []))),
  };

  return aggregated;
}

/**
 * Get malicious IPs from threat feeds
 */
export async function getMaliciousIpsFromFeeds(): Promise<string[]> {
  try {
    const cacheKey = "malicious_ips_feeds";
    const cached = cache.get<string[]>(cacheKey);
    if (cached) return cached;

    const ips: Set<string> = new Set();
    const ipv4Regex = /^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/;

    // 1. Plain-text compromised IPs feed
    try {
      const response = await fetch("https://rules.emergingthreats.net/blockrules/compromised-ips.txt", {
        signal: AbortSignal.timeout(8000),
      });
      if (response.ok) {
        const text = await response.text();
        for (const line of text.split("\n")) {
          const ip = line.trim();
          if (ip && ipv4Regex.test(ip)) {
            ips.add(ip);
          }
        }
      }
    } catch (error) {
      console.error("[Feeds] Error fetching EmergingThreats feed:", error);
    }

    // 2. Authenticated AlienVault OTX subscribed pulses JSON feed
    const otxKey = process.env.ALIENVAULT_OTX_API_KEY?.trim();
    if (otxKey) {
      try {
        const response = await fetch("https://otx.alienvault.com/api/v1/pulses/subscribed?limit=20", {
          headers: { "X-OTX-API-KEY": otxKey, Accept: "application/json" },
          signal: AbortSignal.timeout(8000),
        });
        if (response.ok) {
          const data = await response.json();
          const pulses = Array.isArray(data?.results) ? data.results : [];
          for (const pulse of pulses) {
            const indicators = Array.isArray(pulse?.indicators) ? pulse.indicators : [];
            for (const ind of indicators) {
              if (ind?.type === "IPv4" && typeof ind.indicator === "string" && ipv4Regex.test(ind.indicator.trim())) {
                ips.add(ind.indicator.trim());
              }
            }
          }
        } else {
          console.warn(`[Feeds] OTX pulses/subscribed returned HTTP ${response.status}`);
        }
      } catch (error) {
        console.error("[Feeds] Error fetching OTX pulses feed:", error);
      }
    }

    const result = Array.from(ips);

    // Never return fabricated sample IPs when external feeds fail or are empty.
    if (result.length === 0) {
      return [];
    }

    cache.set(cacheKey, result, 6 * 60 * 60 * 1000); // 6 hour cache
    return result;
  } catch (error) {
    console.error("[Feeds] Error getting malicious IPs:", error);
    return [];
  }
}
