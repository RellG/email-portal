// The email shell every AI-drafted message is wrapped in — a table-based
// layout with a signature block and footer, and no branding of its own.
//
// Deliberately NOT asking Gemini to reproduce this HTML itself: table-based
// email markup (nested tables, mso conditionals, inlined styles) is exactly
// the kind of thing an LLM regenerates slightly wrong some percentage of the
// time, and a broken layout is a worse failure mode than a plain email.
// Instead Gemini only returns plain paragraph text (see lib/gemini.ts); this
// file deterministically wraps it in the exact same chrome every time. The
// wording of the body paragraphs is the only thing that varies per draft.
//
// To brand this: set BRAND_NAME / BRAND_URL below (or add a logo row above
// ${BODY_MARKER}). Keep any image URLs absolute and publicly reachable —
// mail clients do not load relative or authenticated assets.

const BODY_MARKER = '<!--EMAIL_BODY-->';
const SIGNATURE_NAME_MARKER = '<!--SIGNATURE_NAME-->';
const PREHEADER_MARKER = '<!--PREHEADER-->';

/** Optional sender org shown under the signature and in the footer. Empty = omitted. */
const BRAND_NAME = process.env.BRAND_NAME ?? '';
/** Optional link for BRAND_NAME. Ignored when BRAND_NAME is empty. */
const BRAND_URL = process.env.BRAND_URL ?? '';

function paragraphRow(html: string, isFirst: boolean): string {
  const topPadding = isFirst ? '32px' : '16px';
  return `<tr><td style="padding:${topPadding} 32px 0 32px;"><p style="margin:0;font-family:Arial, Helvetica, sans-serif;font-size:16px;line-height:26px;color:#222222;">${html}</p></td></tr>`;
}

function stripTags(html: string): string {
  return html.replace(/<[^>]+>/g, '');
}

function brandLine(): string {
  if (!BRAND_NAME) return '';
  const label = BRAND_URL
    ? `<a href="${BRAND_URL}" style="color:#1155cc;text-decoration:underline;">${BRAND_NAME}</a>`
    : BRAND_NAME;
  return `<p style="margin:3px 0 0 0;font-family:Arial, Helvetica, sans-serif;font-size:14px;line-height:21px;color:#71717a;">${label}</p>`;
}

function footerLine(): string {
  const prefix = BRAND_NAME ? `${BRAND_NAME} &middot; ` : '';
  return `<p style="margin:0;font-family:Arial, Helvetica, sans-serif;font-size:12px;line-height:18px;color:#a1a1aa;">${prefix}Questions? Just reply to this email.</p>`;
}

const SHELL = `<!DOCTYPE html>
<html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><meta http-equiv="X-UA-Compatible" content="IE=edge"></head>
<body style="margin:0;padding:0;background-color:#f4f4f5;">

<div style="display:none;font-size:1px;color:#f4f4f5;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all;">${PREHEADER_MARKER}</div>

<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#f4f4f5"><tr><td align="center" style="padding:28px 16px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" style="max-width:600px;width:100%;">

${BODY_MARKER}

<tr><td style="padding:28px 32px 0 32px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td style="border-top:1px solid #e4e4e7;padding-top:20px;">
${SIGNATURE_NAME_MARKER}
${brandLine()}
</td></tr></table></td></tr>

<tr><td style="padding:24px 32px 30px 32px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td style="border-top:1px solid #e4e4e7;padding-top:16px;">
${footerLine()}
</td></tr></table></td></tr>

</table></td></tr></table>
</body></html>
`;

export interface ShellParams {
  /** Paragraph contents only — no <p>/<tr>/<td> wrapper, this function adds that. May contain <strong>/<br> or {tag}/{{{VAR}}} placeholders. */
  paragraphs: string[];
  senderName?: string | null;
}

export function wrapInBrandShell({ paragraphs, senderName }: ShellParams): string {
  const bodyRows = paragraphs.map((p, i) => paragraphRow(p, i === 0)).join('\n');

  const signatureName = senderName
    ? `<p style="margin:0;font-family:Arial, Helvetica, sans-serif;font-size:16px;line-height:24px;color:#222222;">${senderName}</p>`
    : '';

  const preheaderSource = paragraphs[0] ?? '';
  const preheader = stripTags(preheaderSource).slice(0, 150);

  // Function replacers, not string ones — String.replace(str, string) treats
  // "$$", "$&", "$`" etc. in the *replacement* as special patterns and
  // silently mangles them (e.g. a paragraph containing a literal "$$"
  // collapses to a single "$"). A function replacer inserts its return
  // value verbatim, which matters here since real body text can contain "$"
  // amounts (this is an invoicing feature).
  return SHELL.replace(BODY_MARKER, () => bodyRows)
    .replace(SIGNATURE_NAME_MARKER, () => signatureName)
    .replace(PREHEADER_MARKER, () => preheader);
}
