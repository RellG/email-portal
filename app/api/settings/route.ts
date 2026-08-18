import { NextRequest, NextResponse } from 'next/server';
import { getSettings, updateSettings } from '@/lib/db';

// GET below reads nothing request-specific (no params, no headers), so
// Next.js would otherwise statically prerender it at build time and serve
// that one build-time DB snapshot forever — never reflecting anything
// saved afterward. Force it dynamic so it actually hits the DB per request.
export const dynamic = 'force-dynamic';

/** GET /api/settings -> business context used by Compose with AI. */
export async function GET() {
  return NextResponse.json(getSettings());
}

/** PUT /api/settings { senderName, tone, invoiceTerms, notes } -> saves it. */
export async function PUT(req: NextRequest) {
  const body = await req.json().catch(() => null);
  if (!body) {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  updateSettings({
    senderName: body.senderName ?? null,
    tone: body.tone ?? null,
    invoiceTerms: body.invoiceTerms ?? null,
    notes: body.notes ?? null,
  });

  return NextResponse.json(getSettings());
}
