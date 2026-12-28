# Contributing to SentinelFlow (Sentinel AI)

Thank you for helping improve SentinelFlow. Contributions focused on real detection accuracy, backend hardening, observability, testing, and documentation are especially welcome.

## Guiding Principle: No Fake or Simulated Results

- Do not introduce fabricated metrics, hardcoded "live" counts, or fake integration success responses.
- Any unconfigured external integration must honestly report `NOT CONFIGURED` / `skipped`.
- Synthetic telemetry must remain gated behind `ENABLE_TRAFFIC_SIMULATOR=true` (default `false`).

## Local Setup

```bash
git clone https://github.com/Lakshyagupta23/Sentinelflow-DDOS.git
cd Sentinelflow-DDOS

cp .env.example .env
pnpm install

# Optional Python ML microservice setup
cd ml-service
python -m venv .venv
# Windows: .venv\Scripts\activate  |  Linux/macOS: source .venv/bin/activate
pip install -r requirements.txt
cd ..
```

## Verification Checklist Before Opening a PR

Run all checks locally and ensure they pass (these match `.github/workflows/ci.yml`):

```bash
pnpm check     # TypeScript strict typecheck (tsc --noEmit)
pnpm test      # Vitest suite (real caller, HMAC, RBAC, and integration tests)
pnpm build     # Production Vite + esbuild bundle
```

For Python ML changes:

```bash
cd ml-service
python -m py_compile ml_service.py train_model.py
python -W error -c "import ml_service; assert ml_service.model is not None"
```

## Commit & Pull Request Conventions

- Use [Conventional Commits](https://www.conventionalcommits.org/) (e.g., `feat(ml): ...`, `fix(webhooks): ...`, `docs(readme): ...`).
- Keep one logical change per PR and describe what you tested.
- Never commit `.env`, API tokens, webhook URLs, or database credentials.

## Priority Areas for Contributions

- Training and benchmarking the Isolation Forest on labeled real-world traces (e.g., CIC-DDoS2019).
- Optional Linux eBPF/XDP or NetFlow/sFlow collector for full protocol ratios and Shannon IP entropy.
- Distributed Redis-backed rate limiting and WebSocket fan-out.
- Playwright end-to-end smoke tests in GitHub Actions.
