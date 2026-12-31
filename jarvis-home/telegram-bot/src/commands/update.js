import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, readFileSync, renameSync } from 'node:fs';
import { escapeHtml, code } from '../utils.js';

const HOME = process.env.HOME || '/home/iot';
const JARVIS_DIR = process.env.JARVIS_DIR || `${HOME}/jarvis`;
const UPDATER_SRC = `${JARVIS_DIR}/scripts/jarvis-update.sh`;
const RESULT_FILE = `${JARVIS_DIR}/logs/update-result.json`;
const PREV_SHA_FILE = `${JARVIS_DIR}/logs/update-prev-sha`;
const VERSION_FILE = `${JARVIS_DIR}/version.json`;

// Branch names and SHAs only — this value reaches a shell script argument.
const REF_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;

export function getVersion() {
  try {
    const v = JSON.parse(readFileSync(VERSION_FILE, 'utf-8'));
    if (v.sha) return { sha: String(v.sha), branch: v.branch || 'main' };
  } catch { /* no version file yet */ }
  return null;
}

function shortSha(sha) {
  return sha && sha !== 'unknown' ? sha.slice(0, 7) : 'unknown';
}

/**
 * Spawn the updater detached, from a /tmp copy: setup.sh restarts this bot
 * and overwrites ~/jarvis/scripts, so the updater must not be a child of
 * the bot nor run from the file it replaces.
 */
function spawnUpdater(ref) {
  const tmpScript = `/tmp/jarvis-update-${process.pid}-${Date.now()}.sh`;
  copyFileSync(UPDATER_SRC, tmpScript);
  // Run in a transient systemd user service, NOT as a child of the bot:
  // setup.sh restarts jarvis-telegram-bot, and systemd kills the whole
  // service cgroup — a merely-detached child dies at that step (observed
  // 2026-12-31: updater killed at setup step 12/17, no result written).
  const unit = `jarvis-update-${Date.now()}`;
  const child = spawn('systemd-run', [
    '--user', '--collect', `--unit=${unit}`,
    '--setenv', `JARVIS_DIR=${JARVIS_DIR}`,
    'bash', tmpScript, ref,
  ], { detached: true, stdio: 'ignore', env: { ...process.env, JARVIS_DIR } });
  child.on('error', () => {
    // Fallback if systemd-run is unavailable.
    const fallback = spawn('bash', [tmpScript, ref], {
      detached: true, stdio: 'ignore',
      env: { ...process.env, JARVIS_DIR },
    });
    fallback.unref();
  });
  child.unref();
}

export async function updateCommand(ctx) {
  const arg = (ctx.message.text || '').replace(/^\/update(@\S+)?\s*/i, '').trim();
  const ref = arg || 'main';

  if (!REF_PATTERN.test(ref) || ref.includes('..')) {
    return ctx.replyWithHTML(
      `⚠️ Invalid branch/ref: ${code(ref)}\nUsage: <code>/update [branch]</code>`
    );
  }
  if (!existsSync(UPDATER_SRC)) {
    return ctx.replyWithHTML(
      '🔴 Updater script not found at ' + code(UPDATER_SRC) +
      '\nRun <code>jarvis-update</code> once on the mini-PC to install it.'
    );
  }

  const version = getVersion();
  const from = version ? `${shortSha(version.sha)} (${escapeHtml(version.branch)})` : 'unknown';
  try {
    spawnUpdater(ref);
  } catch (err) {
    return ctx.replyWithHTML(`🔴 Could not start updater: <pre>${escapeHtml(err.message)}</pre>`);
  }
  await ctx.replyWithHTML(
    `⬆️ <b>Updating Jarvis</b>\n` +
    `From: ${code(from)}\n` +
    `To: ${code(ref)}\n` +
    `Pulling and running setup — I'll restart and report the result here.`
  );
}

export async function rollbackCommand(ctx) {
  let prevSha = '';
  try {
    prevSha = readFileSync(PREV_SHA_FILE, 'utf-8').trim();
  } catch { /* no previous update recorded */ }

  if (!/^[0-9a-f]{7,40}$/i.test(prevSha)) {
    return ctx.replyWithHTML('⚠️ No previous version recorded to roll back to.');
  }
  if (!existsSync(UPDATER_SRC)) {
    return ctx.replyWithHTML('🔴 Updater script not found; run <code>jarvis-update</code> on the mini-PC.');
  }
  try {
    spawnUpdater(prevSha);
  } catch (err) {
    return ctx.replyWithHTML(`🔴 Could not start rollback: <pre>${escapeHtml(err.message)}</pre>`);
  }
  await ctx.replyWithHTML(
    `↩️ <b>Rolling back</b> to ${code(shortSha(prevSha))} — I'll restart and report here.`
  );
}

/**
 * Called once on startup: if an update finished while the bot was down,
 * report the outcome to the owner chat and mark the result consumed.
 */
export async function reportPendingUpdate(bot, chatId) {
  if (!existsSync(RESULT_FILE)) return;
  let result;
  try {
    result = JSON.parse(readFileSync(RESULT_FILE, 'utf-8'));
  } catch {
    return;
  }
  // Consume before sending so a crash cannot loop the report.
  try { renameSync(RESULT_FILE, `${RESULT_FILE}.reported`); } catch { /* ignore */ }

  const icon = result.status === 'success' ? '✅'
    : result.status === 'rolled-back' ? '↩️' : '🔴';
  const lines = [
    `${icon} <b>Update ${escapeHtml(result.status || 'finished')}</b>`,
    `${code(shortSha(result.prev_sha))} → ${code(shortSha(result.new_sha))} (${escapeHtml(result.target || 'main')})`,
  ];
  if (result.message) lines.push(escapeHtml(result.message));
  if (result.status !== 'success' && result.log_file) {
    lines.push(`Log: ${code(result.log_file)}`);
  }
  await bot.telegram.sendMessage(chatId, lines.join('\n'), { parse_mode: 'HTML' })
    .catch((err) => console.error('Failed to report update result:', err.message));
}

/**
 * Report update results both on startup and by polling: if an update fails
 * before restarting the bot, there is no startup to trigger the report.
 */
export function startUpdateReporter(bot, chatId) {
  reportPendingUpdate(bot, chatId).catch((err) =>
    console.error('Update report failed:', err.message));
  setInterval(() => {
    reportPendingUpdate(bot, chatId).catch((err) =>
      console.error('Update report failed:', err.message));
  }, 30_000).unref();
}
