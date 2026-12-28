# SentinelFlow (Sentinel AI)

[![CI](https://github.com/Lakshyagupta23/Sentinelflow-DDOS/actions/workflows/ci.yml/badge.svg)](https://github.com/Lakshyagupta23/Sentinelflow-DDOS/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-c5a880.svg)](LICENSE)
[![Release](https://img.shields.io/github/v/release/Lakshyagupta23/Sentinelflow-DDOS)](https://github.com/Lakshyagupta23/Sentinelflow-DDOS/releases)
[![Live Demo](https://img.shields.io/badge/Live-Render-46E3B7.svg)](https://sentinelflow-web-server.onrender.com)

SentinelFlow is a full-stack DDoS Detection and Mitigation Platform built with a drafting-board technical UI (`#c5a880` accent palette, dark/light theme support). It pairs a React 19 + TypeScript SOC console with an Express/tRPC v11 backend, TiDB Cloud / MySQL persistence via Drizzle ORM, a Python FastAPI Isolation Forest service (single-pass NumPy inference), and real external integrations that honestly report unconfigured providers without simulating results.

- **Live Web Server:** [https://sentinelflow-web-server.onrender.com](https://sentinelflow-web-server.onrender.com)
- **Live ML Service:** [https://sentinelflow-ml-service.onrender.com](https://sentinelflow-ml-service.onrender.com)

## Verified Capabilities

- **Self-Hosted Authentication (`server/_core/oauth.ts`, `password.ts`, `sdk.ts`)**: Email/password registration and login using `scrypt` hashing (`timingSafeEqual`, rate limiting, dummy-hash timing mitigation), issuing `HttpOnly` HS256 JWT cookies via `jose`. Optional Google and GitHub OAuth 2.0 with CSRF state cookies (GitHub requires a verified email).
- **Real-Time Event Dispatcher (`server/event-dispatcher.ts`)**: Unified pipeline executed on both `POST /api/ingest/telemetry` and `attacks.create`. Respects live `system_settings` toggles, evaluates numeric/logical `alert_rules`, delivers HMAC-SHA256 webhooks with exponential retry backoff (`server/webhooks-db.ts`), creates in-app notifications, executes active DB playbooks, and broadcasts over cookie-authenticated WebSockets (`/api/ws`).
- **API Ingress Mitigation Enforcement (`server/_core/index.ts`)**: Active `ip_block` (exact/CIDR), `rate_limit`, and `geo_block` (`cf-ipcountry`/`x-country-code` header) rules stored in `mitigation_rules` are enforced directly on SentinelFlow's API ingress (`/api/ingest/telemetry` and `/api/trpc`). External edge/WAF/BGP dropping requires an upstream adapter.
- **Hardened Python ML Microservice (`ml-service/`)**: FastAPI service running scikit-learn Isolation Forest (pinned `scikit-learn==1.6.1`, 150 trees, 6 bounded traffic features) using single-pass NumPy `decision_function` inference (11.05 ms local mean vs 48.32 ms legacy 2-pass DataFrame; 0.192 ms/sample batch-100). Exposes `GET /health`, `GET /model-info` (explicitly reporting `dataset_source: "synthetic_baseline"`), `POST /predict`, and `ML_API_KEY`-protected `POST /train`.
- **Live External Integrations (`server/integrations/`)**: Dynamic env-backed diagnostics and `Test Live API` buttons on `/settings -> Integrations`. Active live integrations on Render: **Jira REST API v3** (Project `SEN`), **Slack Alerts** (Incoming Webhook), **AbuseIPDB v2** (`GET /api/v2/check`), and **AlienVault OTX v1** (`pulse_info` + subscribed JSON feed). Optional connectors (**ServiceNow**, **PagerDuty**, **Splunk**, **Shodan**) honestly report `NOT CONFIGURED` / `skipped` until keys are supplied.
- **Security & Observability**: `X-Powered-By` disabled, `HSTS`/`nosniff`/`DENY`/`Referrer-Policy`/`Permissions-Policy` headers, fixed-window rate limiting, JSON `404` on unknown `/api/*`, global JSON error handler, cross-org `assertOrgAccess()` RBAC checks, SSRF-safe `safeOutboundFetch()`, formula-safe CSV exports, `/api/health` (15s cache + runtime metrics), and admin-only `/api/metrics`.
- **Live Host Telemetry Probe (`live-traffic-probe.py`)**: Reads actual Windows adapter byte counters (`Get-NetAdapterStatistics`) **plus** live TCP socket `tcp_syn_ratio` and Shannon `ip_entropy` (`Get-NetTCPConnection`). `udp_ratio` and `http_ratio` remain explicit defaults without raw packet capture (Npcap/eBPF).
- **Built-in API Docs**: OpenAPI 3.0 JSON (`/api/openapi.json`), Swagger UI (`/api/docs`), and ReDoc (`/api/redoc`).

## Key Endpoints

| Method | Path | Auth | Purpose |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/health` | Public | Live DB, ML service, uptime, memory, latency, and WS count |
| `GET` | `/api/metrics` | Admin session cookie | Full `HealthChecker` & `MetricsCollector` JSON summary |
| `POST` | `/api/ingest/telemetry` | `INGEST_API_KEY` or `ML_API_KEY` | Enforces ingress rules, scores via ML, stores DB rows, runs event dispatcher |
| `GET` | `/api/auth/providers` | Public | Lists enabled OAuth providers |
| `POST` | `/api/auth/register` / `login` / `logout` | Public / Cookie | Self-hosted `scrypt` + `HttpOnly` JWT auth |
| `WS` | `/api/ws` | Origin + JWT cookie | Allowlisted channels (`attacks`, `metrics`, `alerts`, `notifications`) |
| `GET` | `/health`, `/model-info` (ML) | Public | ML readiness, uptime, model hyperparameters, and synthetic dataset disclosure |
| `POST` | `/predict` (ML) | Optional `ML_API_KEY` (`REQUIRE_ML_API_KEY=true`) | Single-pass NumPy Isolation Forest inference |
| `POST` | `/train` (ML) | `ML_API_KEY` | Retrains baseline model and reloads under `RLock` |

## Database Migrations

Schema lives in `drizzle/schema.ts` with versioned SQL migrations:
- `0000` - `0003`: Core tables (`users`, `attacks`, `traffic_metrics`, `alerts`, `mitigation_rules`, `organizations`, `playbooks`, `threat_intelligence`, `webhooks`, `teams`, `notifications`).
- `0004_audit_sync.sql`: Self-hosted auth (`users.passwordHash`, unique email) and extended audit/webhook/team/playbook columns.
- `0005_system_settings.sql`: Persistent admin `system_settings` table.
- `0006_integrity_and_watchlist.sql`: `threat_intelligence.watched` column, unique constraints (`sourceIp`, `organization_members`, `team_members`), and query indexes (`startTime`, `timestamp`, `isRead`).

## Local Development & Verification

```bash
# 1. Install JS dependencies and configure env
cp .env.example .env
pnpm install

# 2. Run checks, tests, and production build
pnpm check
pnpm test
pnpm build

# 3. Run Python ML service (matching pinned scikit-learn 1.6.1)
cd ml-service
pip install -r requirements.txt
python ml_service.py
```

### Environment Variables

See `.env.example` for the full list: `DATABASE_URL`, `JWT_SECRET`, `APP_BASE_URL`, `ML_SERVICE_URL`, `ML_API_KEY`, `REQUIRE_ML_API_KEY`, `INGEST_API_KEY`, `JIRA_*`, `SERVICENOW_*`, `SLACK_*`, `PAGERDUTY_*`, `SPLUNK_*`, `ABUSEIPDB_API_KEY`, `ALIENVAULT_OTX_API_KEY`, `SHODAN_API_KEY`, `ENABLE_TRAFFIC_SIMULATOR` (defaults to `false` so zero fake traffic is generated in production).

## Honest Scope Notes

- The ML model is currently trained on a deterministic **synthetic baseline** (`dataset_source: "synthetic_baseline"` in `/model-info`) and has not yet been trained or benchmarked on labeled real-world packet traces (e.g., CIC-DDoS2019).
- In-memory rate limits, `MetricsCollector`, and WebSocket registries live inside a single Node.js instance.
- Render free-tier web services sleep when idle (~30-60s cold start).

## Community & Documentation

- **License:** [MIT License](LICENSE)
- **Contributing:** [CONTRIBUTING.md](CONTRIBUTING.md)
- **Security Policy:** [SECURITY.md](SECURITY.md)
- **Code of Conduct:** [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md)
- **Major Project Report:** [docs/Sentinel_AI_Major_Project_Report_2026-27.pdf](docs/Sentinel_AI_Major_Project_Report_2026-27.pdf)

---
*Created by [Lakshya Gupta](https://github.com/Lakshyagupta23) & Sthal Pathak (IPEC Project ID: `23PJ-CSE-AIML-25`).*
