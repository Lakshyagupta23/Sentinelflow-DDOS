import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { cache } from "./cache";
import {
  enrichThreatIntelligence,
  getMaliciousIpsFromFeeds,
  queryAbuseIPDB,
  queryAlienVaultOTX,
  verifyThreatIntelProvider,
} from "./external-threat-intel";

describe("External Threat Intelligence", () => {
  beforeEach(() => {
    cache.clear();
  });

  describe("Cache", () => {
    it("should store and retrieve cached values", () => {
      cache.set("test_key", { value: "test" }, 1000);
      const result = cache.get("test_key");
      expect(result).toEqual({ value: "test" });
    });

    it("should return null for expired cache entries", async () => {
      cache.set("test_key", { value: "test" }, 100); // 100ms TTL
      await new Promise((resolve) => setTimeout(resolve, 150));
      const result = cache.get("test_key");
      expect(result).toBeNull();
    });

    it("should check cache existence", () => {
      cache.set("test_key", { value: "test" }, 1000);
      expect(cache.has("test_key")).toBe(true);
      expect(cache.has("nonexistent")).toBe(false);
    });

    it("should delete cache entries", () => {
      cache.set("test_key", { value: "test" }, 1000);
      cache.delete("test_key");
      expect(cache.has("test_key")).toBe(false);
    });

    it("should clear all cache entries", () => {
      cache.set("key1", { value: 1 }, 1000);
      cache.set("key2", { value: 2 }, 1000);
      cache.clear();
      expect(cache.has("key1")).toBe(false);
      expect(cache.has("key2")).toBe(false);
    });
  });

  describe("Threat Intelligence Enrichment", () => {
    it(
      "should return threat intelligence structure",
      async () => {
        // Mock the enrichment function to avoid actual API calls
        const result = await enrichThreatIntelligence("8.8.8.8");

        expect(result).toHaveProperty("ip");
        expect(result).toHaveProperty("reputation");
        expect(result).toHaveProperty("threatLevel");
        expect(result).toHaveProperty("knownBotnets");
        expect(result).toHaveProperty("lastSeen");
        expect(result).toHaveProperty("sources");
      },
      { timeout: 15000 }
    );

    it(
      "should have valid reputation values",
      async () => {
        const result = await enrichThreatIntelligence("8.8.8.8");
        expect(["malicious", "suspicious", "clean"]).toContain(result.reputation);
      },
      { timeout: 15000 }
    );

    it(
      "should have valid threat levels",
      async () => {
        const result = await enrichThreatIntelligence("8.8.8.8");
        expect(["critical", "high", "medium", "low"]).toContain(result.threatLevel);
      },
      { timeout: 15000 }
    );

    it(
      "should return array of known botnets",
      async () => {
        const result = await enrichThreatIntelligence("8.8.8.8");
        expect(Array.isArray(result.knownBotnets)).toBe(true);
      },
      { timeout: 15000 }
    );

    it(
      "should return array of sources",
      async () => {
        const result = await enrichThreatIntelligence("8.8.8.8");
        expect(Array.isArray(result.sources)).toBe(true);
      },
      { timeout: 15000 }
    );

    it(
      "should use sample data fallback",
      async () => {
        // This IP should trigger fallback to sample data
        const result = await enrichThreatIntelligence("192.168.1.100");
        expect(result).toHaveProperty("ip");
        expect(result).toHaveProperty("reputation");
        // Should have sample data sources
        expect(result.sources.length).toBeGreaterThan(0);
      },
      { timeout: 15000 }
    );

    it(
      "should cache results for same IP",
      async () => {
        // Use a different IP to avoid long API calls
        const result1 = await enrichThreatIntelligence("203.0.113.45");
        const result2 = await enrichThreatIntelligence("203.0.113.45");

        // Both should return similar data (from cache on second call)
        expect(result1.ip).toBe(result2.ip);
      },
      { timeout: 20000 }
    );
  });

  describe("AbuseIPDB v2 GET client", () => {
    const originalKey = process.env.ABUSEIPDB_API_KEY;

    afterEach(() => {
      vi.restoreAllMocks();
      if (originalKey === undefined) delete process.env.ABUSEIPDB_API_KEY;
      else process.env.ABUSEIPDB_API_KEY = originalKey;
    });

    it("returns null without calling fetch when ABUSEIPDB_API_KEY is missing", async () => {
      delete process.env.ABUSEIPDB_API_KEY;
      const fetchSpy = vi.spyOn(globalThis, "fetch");
      const res = await queryAbuseIPDB("1.2.3.4");
      expect(res).toBeNull();
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it("sends GET request with query params and Key header and parses score", async () => {
      process.env.ABUSEIPDB_API_KEY = "test-abuse-key";
      const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              ipAddress: "198.51.100.42",
              abuseConfidenceScore: 87,
              usageType: "Data Center/Web Hosting/Transit",
              lastReportedAt: "2026-12-25T10:00:00+00:00",
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        )
      );

      const res = await queryAbuseIPDB("198.51.100.42");
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      const [url, init] = fetchSpy.mock.calls[0];
      expect(url).toBe("https://api.abuseipdb.com/api/v2/check?ipAddress=198.51.100.42&maxAgeInDays=90");
      expect(init?.method).toBe("GET");
      expect(init?.body).toBeUndefined();
      expect(init?.headers).toEqual({
        Key: "test-abuse-key",
        Accept: "application/json",
      });
      expect(res).toMatchObject({
        ip: "198.51.100.42",
        reputation: "malicious",
        threatLevel: "critical",
        threatType: "Data Center/Web Hosting/Transit",
        sources: ["AbuseIPDB"],
      });
    });

    it("maps suspicious and clean scores and handles non-OK responses", async () => {
      process.env.ABUSEIPDB_API_KEY = "test-abuse-key";
      vi.spyOn(globalThis, "fetch")
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ data: { abuseConfidenceScore: 40 } }), { status: 200 })
        )
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ data: { abuseConfidenceScore: 0 } }), { status: 200 })
        )
        .mockResolvedValueOnce(new Response("Unauthorized", { status: 401 }));

      expect(await queryAbuseIPDB("198.51.100.10")).toMatchObject({
        reputation: "suspicious",
        threatLevel: "medium",
      });
      expect(await queryAbuseIPDB("8.8.8.8")).toMatchObject({
        reputation: "clean",
        threatLevel: "low",
      });
      expect(await queryAbuseIPDB("198.51.100.11")).toBeNull();
    });

    it("verifyThreatIntelProvider checks AbuseIPDB without leaking the key", async () => {
      process.env.ABUSEIPDB_API_KEY = "super-secret-abuse-key";
      vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: { abuseConfidenceScore: 0, usageType: "Reserved" },
          }),
          { status: 200 }
        )
      );

      const res = await verifyThreatIntelProvider("abuseipdb");
      expect(res.ok).toBe(true);
      expect(res.detail).toContain("AbuseIPDB v2");
      expect(res.detail).not.toContain("super-secret-abuse-key");
    });

    it("verifyThreatIntelProvider redacts keys from Shodan error messages", async () => {
      process.env.SHODAN_API_KEY = "super-secret-shodan-key";
      vi.spyOn(globalThis, "fetch").mockRejectedValueOnce(
        new Error("Request failed for https://api.shodan.io/api-info?key=super-secret-shodan-key")
      );

      const res = await verifyThreatIntelProvider("shodan");
      expect(res.ok).toBe(false);
      expect(res.detail).toContain("[REDACTED]");
      expect(res.detail).not.toContain("super-secret-shodan-key");
    });
  });

  describe("AlienVault OTX v1 client", () => {
    const originalKey = process.env.ALIENVAULT_OTX_API_KEY;

    afterEach(() => {
      vi.restoreAllMocks();
      if (originalKey === undefined) delete process.env.ALIENVAULT_OTX_API_KEY;
      else process.env.ALIENVAULT_OTX_API_KEY = originalKey;
    });

    it("parses pulse_info count, tags, adversary, and malware_families accurately", async () => {
      process.env.ALIENVAULT_OTX_API_KEY = "test-otx-key";
      const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            indicator: "198.51.100.77",
            type: "IPv4",
            pulse_info: {
              count: 6,
              pulses: [
                {
                  tags: ["ddos", "botnet"],
                  adversary: "APT-Test",
                  malware_families: [{ display_name: "Mirai" }, "Gafgyt"],
                },
              ],
            },
          }),
          { status: 200 }
        )
      );

      const res = await queryAlienVaultOTX("198.51.100.77");
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy.mock.calls[0][1]?.headers).toEqual({ "X-OTX-API-KEY": "test-otx-key" });
      expect(res).toMatchObject({
        ip: "198.51.100.77",
        reputation: "malicious",
        threatLevel: "high",
        threatType: "ddos, botnet",
        threatActor: "APT-Test",
        knownBotnets: ["Mirai", "Gafgyt"],
        sources: ["AlienVault OTX"],
      });
    });

    it("treats zero pulses as clean/low instead of suspicious", async () => {
      process.env.ALIENVAULT_OTX_API_KEY = "test-otx-key";
      vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
        new Response(JSON.stringify({ indicator: "8.8.8.8", type: "IPv4", pulse_info: { count: 0, pulses: [] } }), {
          status: 200,
        })
      );

      const res = await queryAlienVaultOTX("8.8.8.8");
      expect(res).toMatchObject({
        reputation: "clean",
        threatLevel: "low",
        threatType: null,
        knownBotnets: [],
      });
    });

    it("getMaliciousIpsFromFeeds sends X-OTX-API-KEY and parses JSON IPv4 indicators", async () => {
      process.env.ALIENVAULT_OTX_API_KEY = "test-otx-key";
      const fetchSpy = vi
        .spyOn(globalThis, "fetch")
        .mockResolvedValueOnce(new Response("203.0.113.1\n# comment\n", { status: 200 }))
        .mockResolvedValueOnce(
          new Response(
            JSON.stringify({
              results: [
                {
                  indicators: [
                    { type: "IPv4", indicator: "198.51.100.88" },
                    { type: "domain", indicator: "evil.example" },
                  ],
                },
              ],
            }),
            { status: 200 }
          )
        );

      const ips = await getMaliciousIpsFromFeeds();
      expect(ips).toContain("203.0.113.1");
      expect(ips).toContain("198.51.100.88");
      expect(ips).not.toContain("evil.example");
      expect(fetchSpy.mock.calls[1][1]?.headers).toEqual({
        "X-OTX-API-KEY": "test-otx-key",
        Accept: "application/json",
      });
    });
  });
});
