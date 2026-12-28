# Contributing to Lumio

Thanks for taking the time to contribute to **Lumio**! Whether you're reporting a bug, polishing the UI, improving streaming performance, or adding a feature, you're welcome here.

---

## 🗂️ Project Layout

| Directory | Stack | Purpose |
| :--- | :--- | :--- |
| `backend/` | Python 3.12 · FastAPI · MongoDB · Redis | Core REST API, SSE streams, auth/RBAC, Google Drive & Colab subtitle queue |
| `go-streamer/` | Go 1.22+ | High-throughput HTTP Range (32 MB burst), RAM HLS, and Google Drive streaming sidecar |
| `frontend/` | Vite · React · TypeScript · Tailwind | Web app (Cinema, Drive Studio, Private Vault, Admin Console) |
| `mobile/` | Expo · React Native · TypeScript | Native Android app (ExoPlayer, Ad-Free Browser, Offline Downloads, Vault) |
| `nginx/` & `Caddyfile` | Nginx · Caddy | Reverse proxy, gzip compression, and automatic Let's Encrypt HTTPS |

---

## 🚀 Local Development Setup

### 1. Fork & Clone
```bash
git clone https://github.com/<your-username>/Lumio.git
cd Lumio
git checkout -b feat/your-change
```

### 2. Run the Tests Before Opening a PR

**Backend regression tests (Python):**
```bash
python -m unittest tests.test_bugfix_regressions -v
```

**Web frontend typecheck & production build:**
```bash
cd frontend
npm ci
npx tsc --noEmit && npm run build
```

**Mobile typecheck & regression tests:**
```bash
cd mobile
npm ci
npx tsc --noEmit && npm test
```

**Go Streamer unit tests:**
```bash
cd go-streamer
go test -v ./...
```

---

## ✅ Guidelines

- **Keep PRs focused:** One feature or bug fix per pull request makes review much faster.
- **No secrets or personal data:** Never commit `.env`, API keys, MongoDB credentials, WireGuard configs, or personal domain names/IPs.
- **Add a regression test for bug fixes:** If you fix a backend, Go, or mobile bug, add a test in `tests/test_bugfix_regressions.py`, `go-streamer/main_test.go`, or `mobile/tests/regressions.test.mjs` so it never comes back.
- **Respect Dark & Light mode:** Check Web UI changes in both Dark and Light themes, and ensure Android modals use `LumioModal` + `useAndroidSafeInsets()` for bottom navigation clearance.

---

## 💬 Questions or Ideas?

Open a [Feature Request](https://github.com/HummaX/Lumio/issues/new?template=feature_request.md) or [Bug Report](https://github.com/HummaX/Lumio/issues/new?template=bug_report.md) — we're happy to help!
