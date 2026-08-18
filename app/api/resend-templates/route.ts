import { NextResponse } from 'next/server';
import { listResendTemplates, ResendApiError } from '@/lib/resend-api';

export const dynamic = 'force-dynamic';

/**
 * GET /api/resend-templates -> published templates from the Resend account.
 *
 * Only published templates are surfaced, and RESEND_TEMPLATE_PREFIX narrows
 * that further by name. A single Resend account is often shared across
 * several brands or clients, and the API key can see all of them; the prefix
 * keeps this portal's dropdown to the templates that actually belong here.
 * Leave it unset to list every published template.
 */
export async function GET() {
  try {
    const templates = await listResendTemplates();
    const prefix = process.env.RESEND_TEMPLATE_PREFIX ?? '';
    const filtered = templates.filter(
      (t) => t.status === 'published' && t.name.startsWith(prefix)
    );
    return NextResponse.json({ templates: filtered });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error listing templates';
    const status = err instanceof ResendApiError ? err.status : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
