import Database from 'better-sqlite3';
import path from 'node:path';

// Single-file SQLite DB, sat next to the app on disk. This is a one-user
// tool on a home server — no need for a real DB server, and better-sqlite3's
// synchronous API keeps the route handlers simple (no connection pooling,
// no async driver quirks).
const DB_PATH = process.env.EMAILS_DB_PATH ?? path.join(process.cwd(), 'emails.db');

let db: Database.Database | undefined;

export function getDb(): Database.Database {
  if (db) return db;

  db = new Database(DB_PATH);
  db.pragma('journal_mode = WAL');
  db.exec(`
    CREATE TABLE IF NOT EXISTS send_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      resend_id TEXT,
      to_email TEXT NOT NULL,
      from_email TEXT NOT NULL,
      subject TEXT NOT NULL,
      template_id TEXT,
      status TEXT NOT NULL DEFAULT 'sent', -- sent | failed | delivered | bounced | complained
      error TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_send_log_resend_id ON send_log(resend_id);
    CREATE INDEX IF NOT EXISTS idx_send_log_to_email ON send_log(to_email);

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
      send_at TEXT NOT NULL, -- ISO timestamp, UTC
      status TEXT NOT NULL DEFAULT 'pending', -- pending | sent | failed | cancelled
      error TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_scheduled_status_send_at
      ON scheduled_queue(status, send_at);

    -- Singleton row (id fixed at 1) holding business context for the
    -- Compose-with-AI feature — sign-off name, tone, invoice terms, free
    -- notes. Folded into the Gemini system instruction on every draft
    -- request; see lib/gemini.ts.
    CREATE TABLE IF NOT EXISTS settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      sender_name TEXT,
      tone TEXT,
      invoice_terms TEXT,
      notes TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- Freeform notes the user teaches the Compose-with-AI agent over time
    -- ("client Y prefers short emails") — distinct from the single settings
    -- row above: this is an appendable/deletable list, not one blob, folded
    -- into every compose call as a bulleted list. See lib/gemini.ts.
    CREATE TABLE IF NOT EXISTS agent_memory (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      content TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  return db;
}

// ---------- send_log ----------

export interface SendLogEntry {
  resendId?: string | null;
  to: string;
  from: string;
  subject: string;
  templateId?: string | null;
  status?: string;
  error?: string | null;
}

export function logSend(entry: SendLogEntry) {
  const stmt = getDb().prepare(`
    INSERT INTO send_log (resend_id, to_email, from_email, subject, template_id, status, error)
    VALUES (@resendId, @to, @from, @subject, @templateId, @status, @error)
  `);
  const result = stmt.run({
    resendId: entry.resendId ?? null,
    to: entry.to,
    from: entry.from,
    subject: entry.subject,
    templateId: entry.templateId ?? null,
    status: entry.status ?? 'sent',
    error: entry.error ?? null,
  });
  return result.lastInsertRowid;
}

export function listSendLog(limit = 100) {
  return getDb()
    .prepare(`SELECT * FROM send_log ORDER BY id DESC LIMIT ?`)
    .all(limit);
}

/** Called from the Resend webhook to move a log row from sent -> delivered/bounced/complained. */
export function updateSendStatusByResendId(resendId: string, status: string, error?: string) {
  return getDb()
    .prepare(
      `UPDATE send_log
       SET status = ?, error = COALESCE(?, error), updated_at = datetime('now')
       WHERE resend_id = ?`
    )
    .run(status, error ?? null, resendId);
}

// ---------- contacts ----------

export function upsertContact(email: string, name?: string) {
  return getDb()
    .prepare(
      `INSERT INTO contacts (email, name)
       VALUES (?, ?)
       ON CONFLICT(email) DO UPDATE SET
         name = COALESCE(excluded.name, contacts.name),
         last_used_at = datetime('now'),
         use_count = use_count + 1`
    )
    .run(email, name ?? null);
}

/** Autocomplete: most-recently/most-frequently used contacts matching a prefix. */
export function searchContacts(query: string, limit = 8) {
  const like = `%${query.replace(/[%_]/g, '')}%`;
  return getDb()
    .prepare(
      `SELECT email, name FROM contacts
       WHERE email LIKE ? OR name LIKE ?
       ORDER BY use_count DESC, last_used_at DESC
       LIMIT ?`
    )
    .all(like, like, limit);
}

// ---------- scheduled_queue ----------

export interface ScheduledEmail {
  to: string;
  from: string;
  subject: string;
  html: string;
  templateId?: string | null;
  sendAt: string; // ISO timestamp
}

export function enqueueScheduledEmail(email: ScheduledEmail) {
  const stmt = getDb().prepare(`
    INSERT INTO scheduled_queue (to_email, from_email, subject, html, template_id, send_at)
    VALUES (@to, @from, @subject, @html, @templateId, @sendAt)
  `);
  const result = stmt.run({
    to: email.to,
    from: email.from,
    subject: email.subject,
    html: email.html,
    templateId: email.templateId ?? null,
    sendAt: email.sendAt,
  });
  return result.lastInsertRowid;
}

/** Used by scripts/queue-worker.js — rows whose send_at has arrived and are still pending. */
export function getDueScheduledEmails(nowIso: string) {
  return getDb()
    .prepare(
      `SELECT * FROM scheduled_queue WHERE status = 'pending' AND send_at <= ? ORDER BY send_at ASC`
    )
    .all(nowIso);
}

export function markScheduledSent(id: number) {
  return getDb().prepare(`UPDATE scheduled_queue SET status = 'sent' WHERE id = ?`).run(id);
}

export function markScheduledFailed(id: number, error: string) {
  return getDb()
    .prepare(`UPDATE scheduled_queue SET status = 'failed', error = ? WHERE id = ?`)
    .run(error, id);
}

export function listScheduled(limit = 100) {
  return getDb()
    .prepare(`SELECT * FROM scheduled_queue ORDER BY send_at DESC LIMIT ?`)
    .all(limit);
}

// ---------- settings (business context) ----------

export interface BusinessSettings {
  senderName: string | null;
  tone: string | null;
  invoiceTerms: string | null;
  notes: string | null;
}

export function getSettings(): BusinessSettings {
  const row = getDb().prepare(`SELECT * FROM settings WHERE id = 1`).get() as
    | { sender_name: string | null; tone: string | null; invoice_terms: string | null; notes: string | null }
    | undefined;

  return {
    senderName: row?.sender_name ?? null,
    tone: row?.tone ?? null,
    invoiceTerms: row?.invoice_terms ?? null,
    notes: row?.notes ?? null,
  };
}

// ---------- agent_memory ----------

export interface MemoryEntry {
  id: number;
  content: string;
  created_at: string;
}

export function listMemory(): MemoryEntry[] {
  return getDb().prepare(`SELECT * FROM agent_memory ORDER BY id DESC`).all() as MemoryEntry[];
}

export function addMemory(content: string) {
  return getDb().prepare(`INSERT INTO agent_memory (content) VALUES (?)`).run(content);
}

export function deleteMemory(id: number) {
  return getDb().prepare(`DELETE FROM agent_memory WHERE id = ?`).run(id);
}

export function updateSettings(settings: BusinessSettings) {
  return getDb()
    .prepare(
      `INSERT INTO settings (id, sender_name, tone, invoice_terms, notes, updated_at)
       VALUES (1, @senderName, @tone, @invoiceTerms, @notes, datetime('now'))
       ON CONFLICT(id) DO UPDATE SET
         sender_name = excluded.sender_name,
         tone = excluded.tone,
         invoice_terms = excluded.invoice_terms,
         notes = excluded.notes,
         updated_at = excluded.updated_at`
    )
    .run(settings);
}
