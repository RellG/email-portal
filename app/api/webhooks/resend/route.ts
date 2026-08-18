import { NextRequest, NextResponse } from 'next/server';
import crypto from 'node:crypto';
import { updateSendStatusByResendId } from '@/lib/db';

// Resend signs webhooks with Svix — headers svix-id / svix-timestamp / svix-signature,
// secret shaped "whsec_<base64>". Verifying here (rather than trusting the payload
// outright) matters because this endpoint is reachable from the LAN/Tailscale without
// its own auth — signature checking is the only thing standing between "delivery status
// update" and "anyone who can reach this port can flip your send_log to whatever they want."
function verifySvixSignature(payload: string, headers: Headers, secret: string): boolean {
  const id = headers.get('svix-id');
  const timestamp = headers.get('svix-timestamp');
  const signatureHeader = headers.get('svix-signature');
  if (!id || !timestamp || !signatureHeader) return false;

  const secretBytes = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
  const signedContent = `${id}.${timestamp}.${payload}`;
  const expected = crypto.createHmac('sha256', secretBytes).update(signedContent).digest('base64');

  return signatureHeader
    .split(' ')
    .map((part) => part.split(',')[1])
    .filter(Boolean)
    .some((sig) => {
      try {
        return crypto.timingSafeEqual(Buffer.from(sig, 'base64'), Buffer.from(expected, 'base64'));
      } catch {
        return false; // length mismatch etc. — not a match
      }
    });
}

// Maps Resend's event names to the status we store on the send_log row.
const EVENT_STATUS: Record<string, string> = {
  'email.sent': 'sent',
  'email.delivered': 'delivered',
  'email.delivery_delayed': 'delayed',
  'email.bounced': 'bounced',
  'email.complained': 'complained',
};

export async function POST(req: NextRequest) {
  const raw = await req.text();
  const secret = process.env.RESEND_WEBHOOK_SECRET;

  if (secret) {
    if (!verifySvixSignature(raw, req.headers, secret)) {
      return NextResponse.json({ error: 'invalid signature' }, { status: 401 });
    }
  }
  // No secret configured: accept unverified. Fine for a first local run, but set
  // RESEND_WEBHOOK_SECRET in .env.local (from the Resend dashboard) before exposing
  // this endpoint beyond localhost.

  let event: { type?: string; data?: { email_id?: string; error?: { message?: string } } };
  try {
    event = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: 'invalid JSON' }, { status: 400 });
  }

  const status = event.type ? EVENT_STATUS[event.type] : undefined;
  const resendId = event.data?.email_id;

  if (status && resendId) {
    updateSendStatusByResendId(resendId, status, event.data?.error?.message);
  }

  return NextResponse.json({ ok: true });
}
