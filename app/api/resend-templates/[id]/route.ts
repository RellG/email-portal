import { NextResponse } from 'next/server';
import { getResendTemplate, ResendApiError } from '@/lib/resend-api';

export const dynamic = 'force-dynamic';

/** GET /api/resend-templates/:id -> full template detail (subject, html, variables). */
export async function GET(_req: Request, { params }: { params: { id: string } }) {
  try {
    const template = await getResendTemplate(params.id);
    return NextResponse.json(template);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error fetching template';
    const status = err instanceof ResendApiError ? err.status : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
