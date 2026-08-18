import { NextRequest, NextResponse } from 'next/server';
import { composeEmailDraft, GeminiError } from '@/lib/gemini';
import { getSettings, listMemory } from '@/lib/db';

/** POST /api/compose { prompt } -> { subject, html } — drafts an email via Gemini. */
export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const prompt = body?.prompt?.trim();

  if (!prompt) {
    return NextResponse.json({ error: 'prompt is required' }, { status: 400 });
  }

  try {
    const memoryNotes = listMemory().map((m) => m.content);
    const draft = await composeEmailDraft(prompt, getSettings(), memoryNotes);
    return NextResponse.json(draft);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error composing draft';
    const status = err instanceof GeminiError ? 502 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
