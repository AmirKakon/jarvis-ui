# Telegram Bot Orchestrator Plan

Status: proposed 2026-12-31. Owner: Amir. Implementation: small PRs, each
reviewed and merged by Amir, verified after merge before the next step.

## Why

The Jarvis Telegram bot (@kakon_jarvis_bot) is the owner's interface to the
home mini-PC. In practice it often:

- never returns a response, or returns one only after many minutes of silence;
- makes the owner repeat the same request many times;
- answers "Status" by starting a brand-new investigation instead of reporting
  on the work already running;
- defaults to read-only checks even after the owner approved an action;
- claims an action happened (e.g. "restarting") without verifying it did.

Reference incident, 2026-12-31: a qBittorrent stale-bind-mount fix took
~40 minutes and ~15 owner messages. The bot repeatedly delegated read-only
checks to a sub-agent, twice reported a restart that had not taken effect,
and only implemented after the owner explicitly said "Let's implement."

## Root causes in the current code

`jarvis-home/telegram-bot/src/claude.js` and `index.js`:

1. **No job model.** Every message spawns a new Claude Code CLI process via
   buffered `exec()`. Nothing tracks what is running, so "Status" cannot be
   answered from state — it spawns a competing investigation.
2. **No streaming or heartbeat.** Output is buffered until process exit.
   A 6-minute timeout kills the process and discards everything. Stderr goes
   to `/dev/null`, so failures are invisible.
3. **No task state or approval memory.** Each message is stateless apart from
   the last 10 messages truncated to 500 chars each
   (`memory.js: buildMemoryContext`). Approvals are not recorded, so each
   fresh process re-reads the safety rules and re-asks or defaults to
   read-only.
4. **Triple delegation.** Haiku front model → Opus CLI → Haiku `docker-ops`
   subagent (`.claude/agents/docker-ops.md`). Each layer can stall, lose
   context, or report unverified claims.
5. **LLM-guessed ground truth.** Ports, health endpoints and wait times are
   guessed by the model (wrong-port check; 5-second health check in
   `commands/docker.js` producing false "not responding" warnings).
6. **Rate limits burned by status checks.** 20 Opus calls/hour; every
   "Status" consumes one.

## Design principles

### 1. Non-restrictive by default — the bot is there to act

The bot exists to operate the mini-PC. **Acting is the default, not the
exception.**

- Default mode for a task is **implement**: diagnose, fix, verify, report.
- "Read-only" is a mode only when the owner explicitly asks to just check /
  investigate, or for the diagnostic step *inside* an implement task.
- The bot must not narrate "I'm doing a read-only check, no changes made" as
  a safety ritual. It states what it is doing and what it changed.
- Confirmation is required only for genuinely destructive or irreversible
  actions: deleting data/files/volumes, `docker system prune`, removing
  containers/images, disabling services permanently, modifying `.env` /
  secrets, exposing a service beyond the LAN, or anything with no rollback.
  Routine operations — restart/stop/start containers, edit configs with a
  backup/diff, fix mounts, move/organize files, deploy, update — proceed
  without re-asking once the owner asked for the outcome.
- An approval given once is recorded on the job and carried through every
  subsequent step and worker prompt. It is never re-asked.
- Prefer reversible paths (backup before edit, rename before delete) so
  acting fast stays safe.
- Every action is written to the job's audit log: command, result,
  verification. Non-restrictive does not mean unaccountable.

### 2. Orchestrator + background workers (never block the chat)

Modelled on how a personal-agent orchestrator works:

- The bot process is an **orchestrator**: it acknowledges immediately,
  creates a tracked job, and stays responsive for chat and new requests
  while workers run in the background.
- **Jobs are rows in Postgres** (existing DB): id, chat id, description,
  mode (implement/check), status (queued/running/done/failed/cancelled),
  approval state, progress log, result, timestamps.
- Results are delivered as completion messages when jobs finish (handoff),
  not by making the owner wait on a blocked request.

### 3. Message routing

Every incoming message is classified before any expensive model call:

- **New task** → create job, acknowledge with job id.
- **Follow-up / correction** → steer the running job (append to its context
  / queue as its next instruction); never spawn a competing job for the
  same work.
- **Status** → answer instantly from the job registry. Zero LLM calls.
- **Cancel** → kill the worker, mark job cancelled, confirm.
- **Plain chat / knowledge** → cheap front model, never blocked by jobs.

### 4. Parallelism with isolation

- Multiple jobs may run concurrently (configurable cap, start with 2–3),
  each with its own context snapshot so tasks do not contaminate each other.
- Excess jobs queue visibly ("queued behind job #12").
- Per-job context: relevant memory + the full task thread (not last-10
  truncated). No session rotation mid-job. Completion writes a summary back
  to memory.

### 5. Streaming, heartbeat, honest failure

- Workers are spawned processes with streamed output appended to the job
  progress log; Telegram heartbeat edits every ~30s while running
  ("Job #12 · 3 min · checking mounts").
- Timeout returns partial progress + last output, never silence.
- Stderr is captured and surfaced (trimmed) on failure.
- Long results are split across messages instead of truncated at 3,900 chars.

### 6. Verify after act

- A job may report an action done only after a verification step proves it:
  container uptime changed, health endpoint returns 200 (with realistic
  retries), mount resolves to the expected device, file exists at target.
- Unverified claims are reported as unverified, with what was checked.

### 7. Deterministic tools first, one model orchestrating

- Common operations (docker status/restart/logs, downloads, storage,
  services) are code, exposed to the model as tools with a **service
  registry**: correct ports, health URLs, startup wait/retry policy.
- Remove the Haiku→Opus→Haiku triple delegation. One capable model
  orchestrates a job; code executes; sub-agents only where they genuinely
  parallelise independent work, and their results return to the job log.

### 8. MCP / logging surface

- Job log + conversation history readable via a small MCP server (or HTTP
  endpoint) so external assistants (e.g. Muse) can review bot
  conversations, inspect job outcomes, and trigger jobs directly — without
  going through Telegram.

## Phases (each step = one PR, verified before the next)

### Phase 0 — Deploy pipeline (prerequisite)

Current state, verified in repo: `jarvis-home/setup.sh` installs shell
aliases on the mini-PC — `jarvis-update` (`cd ~/repos/jarvis-ui && sudo git
pull && cd jarvis-home && bash setup.sh`, pulls whatever branch is checked
out, normally `main`) and `jarvis-deploy [branch]` (fetch + checkout branch
+ pull + setup). `setup.sh` syncs `telegram-bot/src` to
`~/jarvis/telegram-bot/` and restarts the `jarvis-telegram-bot` systemd user
service (step 12), so a pull + setup does deploy bot changes — but only from
an SSH shell, with no report-back and no rollback.

0.1 `/update [branch]` Telegram command: spawns a **detached** updater
    (systemd-run / nohup) so restarting the bot does not kill the update;
    replies immediately with current SHA → target branch.
0.2 Updater script: record previous SHA, fetch, checkout branch (default
    `main`), pull, run `setup.sh`, capture log to `~/jarvis/logs/update-*.log`.
0.3 Post-restart report: on startup the bot checks for an update-result file
    and messages the owner: old SHA → new SHA, success/failure, log tail on
    failure. `/status` shows running bot version (git SHA).
0.4 Rollback: `/update` failure leaves previous SHA recorded;
    `jarvis-deploy <prev-sha>` / `/rollback` restores it and re-runs setup.

Bootstrap note: Phase 0 itself is deployed once manually via `jarvis-update`
on the mini-PC; every later phase deploys via Telegram `/update` after Amir
merges the PR to `main`.

Done when: merging a PR to `main`, then sending `/update` in Telegram,
results in the bot restarting on the new SHA and reporting it, with no SSH.

### Phase 1 — Reliability core

1.1 `jobs` table + job registry module (create/get/list/update, progress log).
1.2 Worker runner: spawn with streaming, heartbeat edits, timeout with
    partial output, stderr capture. Replaces buffered `exec()` in
    `runOpus`/`sendToClaude`.
1.3 Message router: status/cancel answered from registry; follow-ups steer
    the running job; concurrency cap + visible queue.
1.4 Completion handoff messages + result splitting (no 3,900-char truncation).

Done when: "Status" during a long task answers in <2s with real progress;
a timed-out job returns partial results; two tasks can run in parallel
without interfering.

### Phase 2 — Acting by default

2.1 Job mode + approval state persisted; approval injected into every worker
    prompt ("owner approved X at HH:MM — implement, do not re-ask").
2.2 Prompt/rules rewrite per Principle 1: implement is default; read-only
    only on explicit request; confirmation only for destructive/irreversible
    list; remove read-only narration.
2.3 Verify-after-act checklist in worker prompt + deterministic verification
    helpers (uptime, health with retries, mount device).

Done when: "restart qbittorrent and fix the mount" runs end-to-end after one
approval, and the report includes verification evidence.

### Phase 3 — Deterministic tool layer

3.1 Service registry (ports, health URLs, retry policy) used by
    `commands/docker.js`, `commands/download.js`, and worker tools.
3.2 Docker/download/status operations as callable tools for the orchestrating
    model; retire the `docker-ops` subagent delegation path.
3.3 Health-check retry/backoff fix (no more 5s false alarms).

Done when: routine docker/download requests complete via tools without a
full Opus CLI spawn, or with one short orchestrated call.

### Phase 4 — Context that survives

4.1 Per-job context snapshot (full task thread + relevant memory).
4.2 Completion summaries written to memory; no session rotation mid-job.
4.3 Front-model context uses job state (running jobs listed) so chat answers
    know what is in flight.

### Phase 5 — MCP surface

5.1 Read-only MCP: list jobs, get job log/result, search conversation history.
5.2 Trigger tool: create a job (implement/check) from MCP, with the same
    approval rules; results readable via 5.1.
5.3 Auth: token from `.env`, LAN/Tailscale only by default.

## Out of scope for now

- Multi-user support (bot remains single-owner, `TG_CHAT_ID` allowlist).
- Replacing the web UI / backend orchestrator; this plan covers the
  Telegram bot. Shared job model may later unify both.
- Changing the persona. "Sir" stays.

## Open questions

- Worker model: keep Claude Code CLI (subscription) vs API model with tools.
  CLI is already paid for; API gives cleaner tool use and streaming. Decide
  at Phase 1.2 with a spike if needed.
- Concurrency cap and per-job timeout defaults (start: 3 jobs, 15 min).
- Whether heartbeat edits or new messages are less noisy in practice.
