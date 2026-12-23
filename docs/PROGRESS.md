# Progress

Status words used in this file:

- Done: implemented and run on this machine.
- Built, not connected: implemented and tested with fakes or a local stand-in. The live service was not run.
- Connected: the live service was run and the contract passed (MongoDB Atlas, Redis).

## Phases

- [x] Immediate fix: syntax checker service and tsconfig coverage. Done.
- [~] Phase 3.7 Repair validation engine. Done. One symlink test is skipped without Windows Developer Mode.
- [x] Phase 3.8 Bounded retry mechanism. Done.
- [x] Phase 3.9 Repair report generation. Done.
- [x] Phase 3.10 End-to-end local integration. Done. `npm run repair:demo` with real Gemini and Tirion ends in `awaiting_human_approval`.
- [x] Phase 4 Advanced failure classification. Done.
- [~] Phase 5 Validation and quality gates. Done locally. SonarQube analysis is built and tested with fakes. No SonarQube server is connected.
- [~] Phase 6 GitHub and CI/CD integration. Built, not connected. The GitHub client is tested with a fake transport and a local bare repository. No GitHub App is connected.
- [~] Phase 7 Backend API and database. Repository contract connected to MongoDB Atlas (9 of 9). The API running on MongoDB is not run end to end.
- [~] Phase 8 Distributed queue and workers. Queue contract connected to Redis (10 of 10). The API and worker running on Redis are not run end to end.
- [~] Phase 9 Security and observability. Local controls done. Docker sandbox built, not run (no Docker daemon). OTLP export tested with a fake collector.
- [~] Phase 10 Dashboard and deployment. The dashboard builds and is tested against the API contract with fakes. Dockerfiles, Compose file and CI workflow are written but not run.
- [x] Documentation. README and docs/ updated to the final status.
- [x] Code remediation from the SonarQube export: Security S1 to S12 and Reliability R1 to R17 fixed in code and covered by the test suite. A SonarQube rescan has not been run, so the Sonar ratings are not confirmed. See `SONARQUBE_REMEDIATION_REPORT.md`.
- Maintainability issues (14 in the baseline) are not in the export that was provided, so no changes were made for them.

## Verification snapshot

- `npm run typecheck`: passes.
- `npm run build`: passes.
- `npm run test:unit`: 522 tests, 519 pass, 3 skipped (two symlink tests and one unique-index check that the in-memory store cannot run).
- `client`: typecheck and build pass. `npm audit` reports 0 vulnerabilities for root (all dependencies) and client.
- `demo-repository/src/calculator.js` is unchanged (SHA-256 `147B29D9A7CE9F05450C9E27BE350B7CEADAE5A3688D53376C45D9F4356DD429`).

## Live services

| Area | Status | Needed to connect |
|---|---|---|
| MongoDB repository | Connected (contract passes on Atlas) | Nothing for the contract. API on Mongo still needs a run. |
| Redis queue | Connected (contract passes on Redis) | Nothing for the contract. API and worker on Redis still need a run. |
| GitHub App | Built, not connected | App ID, private key, webhook secret, test repository |
| Docker sandbox and Compose | Built, not connected | Docker daemon on a Linux host |
| SonarQube | Built, not connected | `SONAR_HOST_URL` and `SONAR_TOKEN` |
| OpenTelemetry collector | Built, not connected | `OTLP_ENDPOINT` |
| Deployment | Written, not run | A Linux host with Docker |

## Decisions in effect

- The dashboard keeps the API key in memory only, after validating its format. Nothing is written to browser storage, so a page reload signs the user out.
- Child processes do not receive `TEMP` or `TMP`. Tests that need a temp directory use the runner's own default.
- The repair policy gate runs after diagnosis (see `docs/DECISIONS.md`).