import { NextRequest, NextResponse } from 'next/server';
import { Resend } from 'resend';
import { enqueueScheduledEmail, logSend, upsertContact } from '@/lib/db';

// Constructed lazily, not at module scope: `new Resend(undefined)` throws
// immediately, and `next build` evaluates this module while collecting page
// data — so a module-scope client makes the project unbuildable on any
// machine that doesn't have a real key in its environment.
let client: Resend | null = null;
function resend(): Resend {
  const key = process.env.RESEND_API_KEY;
  if (!key) throw new Error('RESEND_API_KEY is not configured on the server (.env.local)');
  if (!client) client = new Resend(key);
  return client;
}

const DEFAULT_FROM = process.env.RESEND_DEFAULT_FROM ?? 'onboarding@resend.dev';

interface SendBody {
  to: string;
  subject: string;
  html: string;
  from?: string;
  templateId?: string;
  /** Optional ISO timestamp. Present => queue for later instead of sending now. */
  sendAt?: string;
  contactName?: string;
}

export async function POST(req: NextRequest) {
  let body: SendBody;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const { to, subject, html, from = DEFAULT_FROM, templateId, sendAt, contactName } = body;

  if (!to || !subject || !html) {
    return NextResponse.json({ error: 'to, subject, and html are required' }, { status: 400 });
  }

  // Index the recipient for autocomplete regardless of send-now vs scheduled.
  upsertContact(to, contactName);

  // A future send_at means "queue it" — the actual Resend call happens later,
  // in scripts/queue-worker.js, not here.
  if (sendAt) {
    const sendAtDate = new Date(sendAt);
    if (Number.isNaN(sendAtDate.getTime())) {
      return NextResponse.json({ error: 'sendAt is not a valid date' }, { status: 400 });
    }
    const id = enqueueScheduledEmail({ to, from, subject, html, templateId, sendAt: sendAtDate.toISOString() });
    return NextResponse.json({ queued: true, id });
  }

  if (!process.env.RESEND_API_KEY) {
    return NextResponse.json(
      { error: 'RESEND_API_KEY is not configured on the server (.env.local)' },
      { status: 500 }
    );
  }

  try {
    const { data, error } = await resend().emails.send({ from, to, subject, html });

    if (error) {
      logSend({ to, from, subject, templateId, status: 'failed', error: error.message });
      return NextResponse.json({ error: error.message }, { status: 502 });
    }

    logSend({ to, from, subject, templateId, status: 'sent', resendId: data?.id });
    return NextResponse.json({ id: data?.id });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error sending email';
    logSend({ to, from, subject, templateId, status: 'failed', error: message });
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
