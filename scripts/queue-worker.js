#!/usr/bin/env node
/**
 * Background poller for scheduled ("send later") emails.
 *
 * Runs as its own PM2 process, separate from the Next.js app — the app's
 * POST /api/send only ever *enqueues* a row into scheduled_queue when
 * `sendAt` is set; this script is what actually calls Resend once that time
 * arrives. Kept as a plain Node script (not part of the Next.js server) so
 * it keeps polling even if the web app is redeployed/restarted independently.
 *
 * PM2: pm2 start scripts/queue-worker.js --name email-queue-worker
 */
const path = require('node:path');
const fs = require('node:fs');
const Database = require('better-sqlite3');
const { Resend } = require('resend');

// Next.js loads .env.local automatically; this script doesn't, so load it by hand.
loadEnvLocal(path.join(__dirname, '..', '.env.local'));

const POLL_INTERVAL_MS = Number(process.env.QUEUE_POLL_INTERVAL_MS ?? 30_000);
const DB_PATH = process.env.EMAILS_DB_PATH ?? path.join(__dirname, '..', 'emails.db');

// Lazy, for the same reason as app/api/send/route.ts: `new Resend(undefined)`
// throws on construction, and the worker should fail per-send with a logged
// error rather than refusing to start at all.
let client = null;
function resend() {
  const key = process.env.RESEND_API_KEY;
  if (!key) throw new Error('RESEND_API_KEY is not configured (.env.local)');
  if (!client) client = new Resend(key);
  return client;
}
const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');

// Schema must be created here too, not just in lib/db.ts's getDb() — PM2 can
// start this worker before the Next.js app has handled a single request
// (or on a brand-new emails.db), and it would otherwise crash with
// "no such table" on its very first poll.
db.exec(`
  CREATE TABLE IF NOT EXISTS send_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    resend_id TEXT,
    to_email TEXT NOT NULL,
    from_email TEXT NOT NULL,
    subject TEXT NOT NULL,
    template_id TEXT,
    status TEXT NOT NULL DEFAULT 'sent',
    error TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS contacts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL UNIQUE,
    name TEXT,
    last_used_at TEXT NOT NULL DEFAULT (datetime('now')),
    use_count INTEGER NOT NULL DEFAULT 1
  );

  CREATE TABLE IF NOT EXISTS scheduled_queue (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    to_email TEXT NOT NULL,
    from_email TEXT NOT NULL,
    subject TEXT NOT NULL,
    html TEXT NOT NULL,
    template_id TEXT,
    send_at TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    error TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_scheduled_status_send_at ON scheduled_queue(status, send_at);
`);

function loadEnvLocal(filePath) {
  if (!fs.existsSync(filePath)) return;
  for (const line of fs.readFileSync(filePath, 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    const value = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
    if (!(key in process.env)) process.env[key] = value;
  }
}

function getDueEmails() {
  return db
    .prepare(`SELECT * FROM scheduled_queue WHERE status = 'pending' AND send_at <= ? ORDER BY send_at ASC`)
    .all(new Date().toISOString());
}

function markSent(id) {
  db.prepare(`UPDATE scheduled_queue SET status = 'sent' WHERE id = ?`).run(id);
}

function markFailed(id, error) {
  db.prepare(`UPDATE scheduled_queue SET status = 'failed', error = ? WHERE id = ?`).run(error, id);
}

function logSend(entry) {
  db.prepare(
    `INSERT INTO send_log (resend_id, to_email, from_email, subject, template_id, status, error)
     VALUES (@resendId, @to, @from, @subject, @templateId, @status, @error)`
  ).run(entry);
}

async function processDueEmails() {
  const due = getDueEmails();
  if (due.length === 0) return;

  console.log(`[queue-worker] ${due.length} email(s) due`);

  for (const row of due) {
    try {
      if (!process.env.RESEND_API_KEY) throw new Error('RESEND_API_KEY not set');

      const { data, error } = await resend().emails.send({
        from: row.from_email,
        to: row.to_email,
        subject: row.subject,
        html: row.html,
      });

      if (error) throw new Error(error.message);

      markSent(row.id);
      logSend({
        resendId: data?.id ?? null,
        to: row.to_email,
        from: row.from_email,
        subject: row.subject,
        templateId: row.template_id,
        status: 'sent',
        error: null,
      });
      console.log(`[queue-worker] sent #${row.id} -> ${row.to_email}`);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      markFailed(row.id, message);
      logSend({
        resendId: null,
        to: row.to_email,
        from: row.from_email,
        subject: row.subject,
        templateId: row.template_id,
        status: 'failed',
        error: message,
      });
      console.error(`[queue-worker] failed #${row.id}: ${message}`);
    }
  }
}

function pollOnce() {
  // getDueEmails() itself can throw (e.g. DB locked by a concurrent writer) —
  // that's outside the per-row try/catch above, and since Node treats an
  // unhandled promise rejection as fatal by default, one bad poll would
  // otherwise take the whole worker down instead of just skipping a cycle.
  processDueEmails().catch((err) => {
    console.error('[queue-worker] poll failed:', err instanceof Error ? err.message : err);
  });
}

console.log(`[queue-worker] polling ${DB_PATH} every ${POLL_INTERVAL_MS}ms`);
pollOnce();
setInterval(pollOnce, POLL_INTERVAL_MS);
