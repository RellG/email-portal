import { NextResponse } from 'next/server';
import { deleteMemory } from '@/lib/db';

export const dynamic = 'force-dynamic';

/** DELETE /api/memory/:id -> removes a note. */
export async function DELETE(_req: Request, { params }: { params: { id: string } }) {
  const id = Number(params.id);
  if (!Number.isInteger(id)) {
    return NextResponse.json({ error: 'invalid id' }, { status: 400 });
  }
  deleteMemory(id);
  return NextResponse.json({ ok: true });
}
