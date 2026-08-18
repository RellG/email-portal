import { NextRequest, NextResponse } from 'next/server';
import { listMemory, addMemory } from '@/lib/db';

export const dynamic = 'force-dynamic';

/** GET /api/memory -> all notes taught to the Compose-with-AI agent. */
export async function GET() {
  return NextResponse.json({ memory: listMemory() });
}

/** POST /api/memory { content } -> adds a note. */
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const content = body?.content?.trim();
  if (!content) {
    return NextResponse.json({ error: 'content is required' }, { status: 400 });
  }
  addMemory(content);
  return NextResponse.json({ memory: listMemory() });
}
