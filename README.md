# SentinelFlow

SentinelFlow is a full-stack DDoS Detection and Mitigation Platform with a technical blueprint/drafting-board UI (`#c5a880` accent palette, dark/light theme support). It combines real-time traffic telemetry, authenticated WebSocket updates, alert rules, incident playbooks, webhook integrations, multi-tenant organization views, and a Python FastAPI anomaly detection service powered by scikit-learn's Isolation Forest.

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/Lakshyagupta23/Sentinelflow-DDOS)

- **Live Web Server:** [https://sentinelflow-web-server.onrender.com](https://sentinelflow-web-server.onrender.com)
- **Live ML Service:** [https://sentinelflow-ml-service.onrender.com](https://sentinelflow-ml-service.onrender.com)

## Key Features

- **Self-Hosted Authentication (`server/_core/oauth.ts`, `password.ts`, `sdk.ts`)**: Email/password registration and login using `scrypt` hashing (`timingSafeEqual` comparison, rate limiting, and dummy-hash timing mitigation), issuing `httpOnly` HS256 JWT cookies via `jose`. Also supports optional standard Google and GitHub OAuth 2.0 (CSRF `state` cookies; GitHub requires a verified email). No external vendor auth dependencies.
- **Hardened Real-Time Telemetry**: Authenticated WebSocket server (`server/websocket.ts`) reading `httpOnly` JWT cookies, enforcing `Origin` validation, `64 KB` max payload, allowlisted channels, and heartbeat cleanup.
- **AI Anomaly Detection Service (`ml-service/`)**: FastAPI service running scikit-learn's Isolation Forest over traffic features (`trafficVolume`, `requestRate`, `tcp_syn_ratio`, `udp_ratio`, `http_ratio`, `ip_entropy`) with strict Pydantic bounds, thread-safe model reloading (`RLock`), and `ML_API_KEY` protection on `POST /train`.
- **Alert Rules, Playbooks & Webhooks**: Custom rule builders, incident mitigation views, webhook management with SSRF safety checks (`server/_core/urlSafety.ts`, manual redirects, 8s timeout, 4 KB response cap, length-guarded HMAC verification), and admin-scoped org/webhook procedures.
- **Built-in API Docs**: Exposes OpenAPI JSON (`/api/openapi.json`), Swagger UI (`/api/docs`), and ReDoc (`/api/redoc`).
- **CSV Export Protection**: Neutralizes formula injection and properly quotes newlines in exported reports (`client/src/lib/export.ts`).

## Tech Stack

- **Frontend (`client/`)**: React 19, TypeScript, Vite 7, Tailwind CSS 4, Wouter, TanStack Query, tRPC 11, Recharts, Framer Motion, Sonner
- **Backend (`server/`)**: Node.js, Express 4, tRPC 11, Drizzle ORM, `mysql2`, `ws`, `jose`
- **Database**: MySQL 8 / TiDB Cloud (`drizzle/` migrations including `0004_audit_sync.sql`)
- **ML Service (`ml-service/`)**: Python 3.11+, FastAPI, Uvicorn, scikit-learn, pandas, numpy, joblib

## Repository Structure

```text
.
├── client/
│   └── src/
│       ├── components/         # DashboardLayout, ThreeDExplodedNodes, ErrorBoundary, UI
│       ├── hooks/              # useAuth, useRealtimeUpdates, useToast
│       ├── lib/                # tRPC client & CSV export helper
│       └── pages/              # Home, Login, Dashboard, Forensics, Mitigation, Alerts,
│                               # AlertRulesBuilder, PlaybookBuilder, Webhooks, Teams,
│                               # Organizations, ThreatIntelligence, ExecutiveSummary, etc.
├── server/
│   ├── _core/
│   │   ├── index.ts            # Express, tRPC, OpenAPI, WS & anomaly detector startup
│   │   ├── oauth.ts            # Email/password & optional Google/GitHub auth routes
│   │   ├── password.ts         # scrypt password hashing & verification
│   │   ├── sdk.ts              # HS256 JWT session management (jose)
│   │   ├── cookies.ts          # HttpOnly SameSite=Lax cookie options
│   │   ├── env.ts              # Environment config & ML_SERVICE_URL normalization
│   │   ├── urlSafety.ts        # SSRF protection for outbound webhooks
│   │   ├── notification.ts     # Local log or optional OWNER_WEBHOOK_URL notifier
│   │   ├── context.ts          # tRPC request context
│   │   ├── trpc.ts             # Procedure definitions
│   │   ├── systemRouter.ts     # System router
│   │   └── vite.ts             # Dev/static asset serving
│   ├── routers.ts              # tRPC API routes
│   ├── db.ts                   # Drizzle / MySQL2 pool layer
│   ├── websocket.ts            # Cookie-authenticated WebSocket server
│   ├── webhooks-db.ts          # Webhook persistence & safe delivery
│   ├── teams-db.ts             # Team queries
│   ├── advanced-services.ts    # Alert rule & service helpers
│   └── monitoring/             # Anomaly detector client polling ML service
├── ml-service/
│   ├── ml_service.py           # FastAPI endpoints (/health, /predict, /train)
│   ├── train_model.py          # Baseline Isolation Forest trainer
│   └── requirements.txt
├── drizzle/                    # Schema & SQL migrations (0000..0004_audit_sync.sql)
├── docker-compose.yml          # Optional local MySQL 8.0 container
├── render.yaml                 # Render blueprint (ML service + Web server)
├── .env.example                # Environment variable template
└── package.json
```

## Authentication Endpoints

| Method | Path | Purpose |
| :--- | :--- | :--- |
| `GET` | `/api/auth/providers` | Reports enabled OAuth providers (Google / GitHub) |
| `POST` | `/api/auth/register` | Create an email/password account |
| `POST` | `/api/auth/login` | Sign in and receive an `httpOnly` JWT cookie |
| `POST` | `/api/auth/logout` | Clear session cookie |
| `GET` | `/api/auth/google`, `/api/auth/google/callback` | Optional Google OAuth 2.0 flow |
| `GET` | `/api/auth/github`, `/api/auth/github/callback` | Optional GitHub OAuth 2.0 flow |

## ML Service Endpoints

| Method | Path | Auth | Purpose |
| :--- | :--- | :--- | :--- |
| `GET` | `/health` | Public | Returns `{ "status": "healthy", "model_loaded": bool }` |
| `POST` | `/predict` | Public | Scores validated traffic features with Isolation Forest |
| `POST` | `/train` | `ML_API_KEY` (`X-API-Key` or `Authorization: Bearer`) | Retrains and atomically reloads the model |

## Environment Variables

Copy `.env.example` to `.env`:

| Variable | Description |
| :--- | :--- |
| `DATABASE_URL` | MySQL / TiDB connection string (`mysql://user:password@host:port/db`). |
| `JWT_SECRET` | Random 32+ character secret for signing session JWTs. |
| `APP_BASE_URL` | Public base URL (e.g. `http://localhost:3000` or Render URL) used for OAuth callbacks. |
| `PORT` | Web server port (default `3000`; ML service defaults to `5000`). |
| `ML_SERVICE_URL` | Base URL for the Python ML service (bare hostnames are normalized to `https://`). |
| `ML_API_KEY` | Required secret protecting `POST /train` on the ML service. |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | Optional Google OAuth 2.0 credentials. |
| `GITHUB_CLIENT_ID` / `GITHUB_CLIENT_SECRET` | Optional GitHub OAuth 2.0 credentials. |
| `OWNER_WEBHOOK_URL` | Optional outbound webhook URL for owner notifications. |

## Local Development

### Prerequisites

- **Node.js** v20+ and **pnpm** 10+
- **Python** v3.11+
- **MySQL 8 / TiDB** (or start the local container with `docker compose up -d db`)

### Setup & Run

```bash
# 1. Configure environment
cp .env.example .env

# 2. Install JS dependencies and sync database schema
pnpm install
pnpm db:push

# 3. Start Express API + Vite dev server (http://localhost:3000)
pnpm dev
```

In a second terminal, start the Python ML service (defaults to `http://127.0.0.1:5000`):

```bash
cd ml-service
python -m venv .venv

# Windows
.venv\Scripts\activate
# macOS / Linux
source .venv/bin/activate

pip install -r requirements.txt
python ml_service.py
```

On Windows with an existing `.venv`, you can also run `pnpm ml:dev` from the repo root.

### Checks & Tests

```bash
pnpm check    # TypeScript type-check (tsc --noEmit)
pnpm test     # Vitest test suite (vitest run)
pnpm build    # Production build (vite build + esbuild server bundle)
```

## Production Build & Deployment

```bash
pnpm build
pnpm start
```

`render.yaml` deploys two Render web services:
1. **`sentinelflow-ml-service`** (`rootDir: ml-service`, `uvicorn ml_service:app --host 0.0.0.0 --port $PORT`, auto-generated `ML_API_KEY`).
2. **`sentinelflow-web-server`** (`pnpm install && pnpm build` / `pnpm start`, linked `ML_API_KEY`, `ML_SERVICE_URL=https://sentinelflow-ml-service.onrender.com`, auto-generated `JWT_SECRET`, and user-supplied `DATABASE_URL`).

When deploying to an existing TiDB/MySQL database created before the self-hosted auth update, apply `drizzle/0004_audit_sync.sql` (adds `users.passwordHash`, unique email constraint, and extended audit/webhook/team/playbook tables).

---
*Created by [Lakshya Gupta](https://github.com/Lakshyagupta23).*
