# Security

## Threat model

The system feeds CI logs and repository code, both untrusted, to an LLM and to a coding agent, then runs the result. The main risks are: a prompt-injected repair that edits files it should not touch, a repair that escapes its workspace, secrets leaking into logs or reports, forged webhooks, and an unreviewed change reaching a repository. The controls below address each. The AI is never the only authority on whether a repair is safe. Deterministic gates decide, and a human approves.

## Tirion CLI flags

```
--mode ask --access manual --shell-sandbox required --deny-tool * --no-subagents --no-memory-auto-save --max-model-requests 3 --prompt-permission-mode fail-on-ask
```

| Flag | Effect |
|---|---|
| `--mode ask` | Tirion answers and proposes; it does not run autonomously |
| `--access manual` | Tool access needs explicit permission |
| `--shell-sandbox required` | Any shell command must run inside Tirion's sandbox |
| `--deny-tool *` | All tools are denied by default |
| `--no-subagents` | Tirion cannot spawn other agents |
| `--no-memory-auto-save` | Nothing is written to Tirion's memory between runs |
| `--max-model-requests 3` | Caps model calls per run |
| `--prompt-permission-mode fail-on-ask` | A permission prompt fails the run instead of waiting |

`tests/unit/tirion-contract.test.ts` checks these flags. `tests/integration/tirion-security.integration.test.ts` asked Tirion to write outside its working directory and no file was created (run once, PASSED).

## Execution allowlist

`src/services/execution-allowlist.ts`: only `src/calculator.js` may appear in `appliedChanges`, and it must match the pinned corrected file after whitespace is removed. `tests/calculator.test.js` and `package.json` must keep their baseline hashes. A failed gate returns `manual_review_required` and the tests are not run.

## Process control

`runBounded` (`src/utils/process.util.ts`) runs with `shell: false` and a timeout. On timeout it kills the whole tree with `taskkill /T /F /PID` on Windows and a process-group SIGKILL on POSIX. Output is capped at 1 MiB per stream.

## Raw-byte hashing

SHA-256 is computed over raw file bytes, not a UTF-8 decoded string, so files that differ only in invalid UTF-8 hash differently. Functions: `hashBytes`, `hashFileBytes`, `hashFile`, `hashContent`.

## Logging and redaction

`src/utils/logger.ts` writes JSON lines and redacts every string value. `redact()` masks Gemini-style `AIza` keys, `AKIA` IDs, bearer tokens, PEM private key blocks, password/token/secret assignments, and environment values of 8 or more characters for names ending in KEY, TOKEN, SECRET or PASSWORD. It is used in `validation.service`, `tirion.provider` and `omega-tirion.tool`. Reports and the CLI output also pass through it.

## Path and workspace safety

`resolveSafeFile` rejects path traversal, symlinks and hard links (`nlink > 1`). `destroyWorkspace` refuses paths outside the OS temp directory, directories without the `.agentic-cicd-workspace` marker, and marker IDs that do not match.

## Webhook security

`X-Hub-Signature-256` HMAC-SHA256 over the raw body, compared with `timingSafeEqual`. A missing secret fails closed. Deliveries are deduplicated for 24 hours. Payloads whose `updated_at` is older than 24 hours are rejected. The in-memory delivery store is single-process only.

## API key security

Only SHA-256 digests of keys are kept. Raw keys are never stored. Per-key token-bucket rate limiting applies. Error responses carry no stack traces.

## Human approval

Repairs are never merged automatically. A validated job stops at `awaiting_human_approval`. Approval needs `POST /api/jobs/:jobId/approve` from an approver key with the SHA-256 of the validated patch. The repository checkout service has no push function.

## Blocker: no OS-level isolation

Docker is not running, so Tirion executes in a temporary directory on the host OS instead of a container. There is no network namespace isolation, no CPU or memory cgroup limit, and no non-root user enforcement. The allowlist gate, the path checks and Tirion's own sandbox flags are the compensating controls. To unblock, start Docker on a Linux host and configure the Docker sandbox in `omega.agent.json`.

## GitHub App least privilege
The live client (`src/integrations/github/live-github-client.ts`) authenticates as a GitHub App. `createAppJwt` signs RS256 with `node:crypto` (iat 60 s back, exp 9 min). Each installation token is requested for one repository with the permissions below. `createLiveGitHubClient` throws when `GITHUB_APP_ID` or `GITHUB_APP_PRIVATE_KEY` is missing or the key is invalid, and its messages name variables only.

| Permission | Level | Used for |
| --- | --- | --- |
| contents | write | push the repair branch |
| pull_requests | write | open the repair PR and comment |
| checks | write | create the check run |
| actions | read | list jobs and download job logs |
| metadata | read | required by GitHub |

GitHub cannot scope `contents: write` to a branch prefix, so the token could write to any branch the App can see. Enable branch protection on default and release branches in every repository the App is installed on. The code adds its own guards: `src/services/repair-branch.service.ts` pushes only `refs/heads/agentic-cicd/repair/<jobId>` to the same ref, never forces, and refuses protected names. The client has no merge, deploy or branch deletion method. The git token travels in the environment (`http.extraheader`), never in argv or the remote URL, and error text is scrubbed. Loop prevention uses `isRepairBranch` and the app bot check in `workflow-run-parser.ts`. The live path was tested with a fake transport and a local bare repository only. It has never contacted GitHub.
## Never commit secrets

`.env` is gitignored. Do not commit API keys, webhook secrets or GitHub App private keys.
