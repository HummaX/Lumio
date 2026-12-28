## Summary
Briefly describe what this PR changes and why.

## Type of Change
- [ ] 🐛 Bug fix (non-breaking change that fixes an issue)
- [ ] ✨ New feature (non-breaking change that adds functionality)
- [ ] ⚡ Performance / UI polish
- [ ] 📝 Documentation / CI / chore

## Area Affected
- [ ] Backend (`backend/`)
- [ ] Go Streamer (`go-streamer/`)
- [ ] Web Frontend (`frontend/`)
- [ ] Android App (`mobile/`)
- [ ] Docker / Deployment (`start.sh`, `docker-compose.yml`, `nginx/`, `Caddyfile`)

## Verification Checklist
- [ ] Backend tests pass (`python -m unittest tests.test_bugfix_regressions -v`)
- [ ] Web build passes (`cd frontend && npx tsc --noEmit && npm run build`)
- [ ] Mobile tests pass (`cd mobile && npx tsc --noEmit && npm test`)
- [ ] Go Streamer tests pass (`cd go-streamer && go test ./...`)
- [ ] Verified in both Dark & Light mode (if Web UI changed)
- [ ] No secrets, credentials, `.env` values, or personal domains/IPs committed

## Screenshots (if UI change)
*Attach before/after screenshots if applicable.*
