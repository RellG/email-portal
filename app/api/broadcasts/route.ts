import { NextResponse } from 'next/server';
import { listResendBroadcasts, ResendApiError } from '@/lib/resend-api';

export const dynamic = 'force-dynamic';

/**
 * GET /api/broadcasts -> broadcast history from the shared Resend account.
 * Read-only on purpose — this portal doesn't create or send broadcasts
 * (that's a one-to-many, hard-to-undo action already handled elsewhere for
 * outreach campaigns); this just shows what's happened.
 */
export async function GET() {
  try {
    const broadcasts = await listResendBroadcasts();
    return NextResponse.json({ broadcasts });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error listing broadcasts';
    const status = err instanceof ResendApiError ? err.status : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
