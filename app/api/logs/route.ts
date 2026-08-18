import { NextRequest, NextResponse } from 'next/server';
import { listSendLog, listScheduled } from '@/lib/db';

/**
 * GET /api/logs -> { sent, scheduled }
 * Not in the original handoff doc's route map, but the UI's log/scheduled
 * views need somewhere to read from — added rather than querying the
 * SQLite file straight from a client component.
 */
export async function GET(req: NextRequest) {
  const limit = Number(req.nextUrl.searchParams.get('limit') ?? 100);
  return NextResponse.json({
    sent: listSendLog(limit),
    scheduled: listScheduled(limit),
  });
}
