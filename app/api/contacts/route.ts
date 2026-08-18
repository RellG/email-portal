import { NextRequest, NextResponse } from 'next/server';
import { searchContacts, upsertContact } from '@/lib/db';

/** GET /api/contacts?q=jan  -> autocomplete matches by email or name */
export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams.get('q')?.trim() ?? '';
  if (!q) return NextResponse.json({ contacts: [] });

  const contacts = searchContacts(q);
  return NextResponse.json({ contacts });
}

/** POST /api/contacts { email, name } -> save/update a contact directly (not tied to a send) */
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  if (!body?.email) {
    return NextResponse.json({ error: 'email is required' }, { status: 400 });
  }
  upsertContact(body.email, body.name);
  return NextResponse.json({ ok: true });
}
