# Email Portal

A self-hosted portal for sending formatted client emails through the
[Resend](https://resend.com) API — live HTML preview, template variable
substitution (`{client_name}`, `{invoice_num}`, ...), contact autocomplete,
a persistent SQLite send log, scheduled ("send later") delivery, an AI
"Compose with AI" draft-writer (Gemini, free tier), and read access to your
Resend account's own Templates and Broadcasts.

It is a single-tenant internal tool: no login, no multi-user support, no
public sign-up. Run it on a machine only you can reach.

## Stack

Next.js 14 (App Router) · TypeScript · Tailwind CSS · `resend` SDK ·
`better-sqlite3` · lucide-react · PM2 · Gemini API (`gemini-flash-latest`)

## Setup

```bash
npm install          # compiles better-sqlite3's native binding for this host
cp .env.local.example .env.local
```

Then fill in `.env.local`:

| Variable | Required | Notes |
| --- | --- | --- |
| `RESEND_API_KEY` | yes | Must be a **full access** key. A `sending_access` key 401s on the Templates and Broadcasts read endpoints with "restricted to only send emails". |
| `RESEND_DEFAULT_FROM` | no | Default `From:` header. Must be on a domain verified in your Resend account, or use `onboarding@resend.dev` for testing. |
| `RESEND_WEBHOOK_SECRET` | no | Signing secret for `/api/webhooks/resend`. Unset means the endpoint accepts unverified events — fine for a first local test, not otherwise. |
| `RESEND_TEMPLATE_PREFIX` | no | Only list published Resend templates whose name starts with this. Useful when one Resend account is shared across several brands. Unset lists all published templates. |
| `GEMINI_API_KEY` | no | Enables Compose with AI. Free key from aistudio.google.com/apikey — must start `AIza...`; a token starting `AQ.` is a short-lived OAuth token, not an API key. |
| `BRAND_NAME` / `BRAND_URL` | no | Optional org name and link rendered under the signature and in the email footer. Unset leaves the shell unbranded. |
| `EMAILS_DB_PATH` | no | Defaults to `emails.db` beside the app. |
| `QUEUE_POLL_INTERVAL_MS` | no | Scheduled-send worker poll interval, default 30000. |

## Run

```bash
npm run dev -- -p 3300          # development
```

Production, under PM2 — this runs both the app and the scheduled-send
worker:

```bash
npm run build
pm2 start ecosystem.config.js
pm2 save
```

`pm2 save` persists the process list; if PM2 isn't registered as a boot
service on your host yet, run `pm2 startup` once first.

## Compose with AI

A prompt box above the editor (`lib/gemini.ts`, `POST /api/compose`) —
describe what the email should say and it drafts a subject + HTML body into
the same editor you'd otherwise fill in by hand. Nothing is sent
automatically; it only populates the draft fields for you to review, edit,
and send yourself.

- Model: `gemini-flash-latest` — an alias Google keeps pointed at their
  current default flash model, used instead of a dated model id
  (`gemini-2.5-flash`) because Google can and does 404 dated ids for new
  API keys ("no longer available to new users") without warning.
- Free tier, rate-limited by Google. Fine for occasional use, will 429 if
  you hammer it.
- The model is instructed to reuse this app's `{client_name}` /
  `{invoice_num}` / etc. tags where relevant, so AI drafts stay compatible
  with the placeholder fill-in fields. Edit `SYSTEM_INSTRUCTION` in
  `lib/gemini.ts` to change tone, length, or style.

**Settings tab** — sign-off name, tone, standard invoice terms, and
free-text notes, stored in the `settings` table
(`app/api/settings/route.ts`) and folded into the system instruction on
every `/api/compose` call (`buildSystemInstruction()` in `lib/gemini.ts`).
The sign-off name also pre-fills the `{sender_name}` placeholder.

**Memory tab** — an appendable list of short standing notes ("client Acme
Co prefers short emails", "never mention discounts unprompted"), separate
from the one-shot Settings row. Stored in `agent_memory`
(`app/api/memory/route.ts`) and folded into every compose call as a
bulleted list.

## The email shell is generated deterministically, not by the model

Gemini writes no HTML at all. It returns `{subject, paragraphs: string[]}`
— plain text per paragraph, `{tag}` placeholders allowed, no markup beyond
`<strong>`/`<br>` — and `lib/brand-shell.ts` wraps those paragraphs in the
same table-based layout every time before anything reaches the editor.

This was a deliberate choice over asking the model to produce the layout
itself: an LLM regenerating nested tables and `mso` conditionals gets it
slightly wrong often enough that a broken header or footer is a real risk,
and that is a worse failure mode than a plain email. To brand the output,
set `BRAND_NAME` / `BRAND_URL`, or edit the `SHELL` template in
`lib/brand-shell.ts` directly to add a logo row and social icons. Keep any
image URLs absolute and publicly reachable — mail clients will not load
relative or authenticated assets.

One subtlety worth preserving if you edit that file: paragraph text is
spliced in with *function* replacers (`.replace(marker, () => str)`), not
string ones. When the replacement argument to `String.replace()` is a
string, `$$`, `$&`, etc. inside it are special substitution patterns rather
than literal text, so a paragraph containing a literal `$$` would silently
collapse to a single `$`. That matters here — this is an invoicing tool and
real body text contains `$` amounts.

## Templates

- Resend templates use `{{{VAR}}}` (triple-brace) variables; this app's own
  templates in `lib/templates.ts` use `{tag}` (single-brace).
  `lib/templates.ts` handles both with one regex, so the fill-in-field UI
  doesn't care which convention a given template uses.
- The Broadcasts tab is **read-only**. It lists what has already been sent
  from the account; this portal has no create-or-send-a-broadcast
  capability. That's a one-to-many send with no easy undo, deliberately not
  added here.

## How sending works

- **Send now**: `POST /api/send` calls the Resend API directly and writes a
  row to `send_log`.
- **Send later**: same endpoint with a `sendAt` timestamp — instead of
  calling Resend it writes a row to `scheduled_queue`, and
  `scripts/queue-worker.js` (a separate PM2 process polling every
  `QUEUE_POLL_INTERVAL_MS`) picks up due rows and sends them.
- **Delivery status**: point a Resend webhook at `POST
  /api/webhooks/resend` to have `send_log` rows updated from `sent` to
  `delivered` / `bounced` / `complained`. Set `RESEND_WEBHOOK_SECRET` so
  the endpoint verifies the Svix signature — it has no auth of its own
  otherwise.

## Data

Everything lives in `emails.db` (SQLite, WAL mode) beside the app:

- `send_log` — every send attempt, its status, and any error
- `contacts` — autocomplete index, built automatically as you send
- `scheduled_queue` — pending/sent/failed "send later" jobs
- `settings`, `agent_memory` — Compose-with-AI context

The database is gitignored. Back it up separately if the history matters
to you; `auto-backup.sh` commits and pushes source changes only.

## Deploying to a 32-bit ARM host (Raspberry Pi and similar)

Some Raspberry Pi installs report `aarch64` from `uname -m` while running a
**32-bit userland** (Raspbian armhf — `node` is an `armv7` binary and
`dpkg --print-architecture` says `armhf`). Next.js dropped prebuilt native
SWC binaries for 32-bit ARM after `13.2.x`, and the WASM fallback is broken
for this case too: its synchronous binding loader, used mid-build, still
has an unimplemented `TODO(sokra) Support wasm option` as of 14.2.x. So
`next build` and `next dev` both hang or crash there with "Failed to load
SWC binary for linux/arm".

This does not affect *running* the app — `next start` on prebuilt output is
plain Node.js and needs no compiler. Build on a 64-bit machine and ship
`.next/` over:

```bash
# on a normal 64-bit machine, same source tree:
npm install && npm run build
tar -czf next-build.tar.gz .next

# on the target host, after copying the tarball over:
rm -rf .next && tar -xzf next-build.tar.gz && rm next-build.tar.gz
pm2 restart email-portal
```

The build output is portable JS/HTML with no native code in it.
`better-sqlite3` is the one native dependency and is excluded from the
bundle via `serverExternalPackages` in `next.config.mjs`, so it is compiled
separately by `npm install` on the target host where it can match that
host's architecture.

If you bump `next` past `14.2.33`, check that a matching
`@next/swc-wasm-nodejs` version exists on npm first — Next requests that
package by exact version string, and if a patch release didn't get a
matching wasm publish, the on-demand-download path crashes outright instead
of falling back. (That is exactly what happened going 14.2.33 → 14.2.35,
hence the pin.) It only affects building, never `next start`.

## Backups

`auto-backup.sh` commits and pushes any source changes, and no-ops when
there's nothing to commit. Cron it if you want, e.g. hourly:

```cron
0 * * * * /path/to/email-portal/auto-backup.sh >> /path/to/email-portal/auto-backup.log 2>&1
```

It needs an `origin` remote to push; without one it still commits locally
and skips the push.

## HTTPS

Not included. Put it behind whatever reverse proxy you already run (Caddy,
nginx, a Cloudflare tunnel) if you need TLS or access from outside the
local network. There is no authentication in the app itself — anyone who
can reach the port can send mail as you.

## License

MIT — see [LICENSE](LICENSE).
