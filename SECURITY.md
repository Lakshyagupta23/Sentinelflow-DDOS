# Security Policy

## Supported Versions

| Version | Supported |
| :--- | :--- |
| `main` / `v1.0.x` | Yes |
| `< 1.0.0` (pre-audit tags) | No |

## Reporting a Vulnerability

Please **do not** open a public GitHub issue for security vulnerabilities.

Instead, report vulnerabilities privately through GitHub Security Advisories:
- Open `https://github.com/Lakshyagupta23/Sentinelflow-DDOS/security/advisories/new`
- Include reproduction steps, affected endpoint/file, impact assessment, and any suggested fix.

### Response Expectations

- **Initial acknowledgment:** within 72 hours.
- **Triage & severity assessment:** within 7 days.
- **Fix & disclosure:** coordinated privately once a patch is verified on `main`.

## Known Scope & Security Model

- Self-hosted authentication uses `scrypt` password hashing (`timingSafeEqual`, rate limiting, dummy-hash timing mitigation) and `HttpOnly` HS256 JWT cookies.
- Outbound webhooks and threat-intel calls enforce `https://`, DNS private/loopback/metadata blocking (`server/_core/urlSafety.ts`), timeouts, and body size caps.
- `POST /train` on the ML service always requires `ML_API_KEY`; `POST /predict` can be locked down by setting `REQUIRE_ML_API_KEY=true`.
- Do not submit reports solely noting that the default ML baseline uses synthetic data (`dataset_source: "synthetic_baseline"` in `/model-info`) or that external WAF/BGP packet dropping is out of scope; both are documented design limits.
