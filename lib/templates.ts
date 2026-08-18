export interface EmailTemplate {
  id: string;
  name: string;
  subject: string;
  /** Raw HTML with {placeholder} tags — kept simple and human-editable. */
  html: string;
}

/** Every {tag} used across templates below — surfaced in the UI as fill-in fields. */
export const PLACEHOLDER_TAGS = [
  'client_name',
  'invoice_num',
  'amount_due',
  'due_date',
  'project_name',
  'sender_name',
] as const;

export type PlaceholderTag = (typeof PLACEHOLDER_TAGS)[number];

// Local templates are intentionally minimal: published templates pulled in
// from the Resend account (the "Resend templates" dropdown group) plus
// Compose with AI cover the real drafting paths, so hardcoded sample
// templates were just placeholder content nobody used. "Blank" stays as the
// manual empty starting point — add your own entries here if you want
// checked-in templates.
export const TEMPLATES: EmailTemplate[] = [
  {
    id: 'blank',
    name: 'Blank',
    subject: '',
    html: `<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;color:#1a1a1a">
  <p>Hi {client_name},</p>
  <p></p>
  <p>Best,<br/>{sender_name}</p>
</div>`,
  },
];

export function getTemplate(id: string): EmailTemplate | undefined {
  return TEMPLATES.find((t) => t.id === id);
}

// Matches both this app's own {tag} convention and Resend's {{{VAR}}} template
// syntax (pulled-in Resend templates use the latter) — one regex, tried
// triple-brace first, so the same fill-in-field UI works for either source
// without the user needing to know which convention a given template uses.
// Order matters here only in principle: at the position of a triple-braced
// tag's opening `{`, the triple-brace alternative already matches the full
// `{{{TAG}}}` span, so the engine's lastIndex jumps past it before the
// single-brace alternative ever gets a chance to match the inner `{TAG}`.
const PLACEHOLDER_RE = /\{\{\{(\w+)\}\}\}|\{(\w+)\}/g;

/** Replace every {tag} / {{{TAG}}} in `text` with the matching value from `values`; unknown tags pass through untouched. */
export function fillPlaceholders(text: string, values: Record<string, string>): string {
  return text.replace(PLACEHOLDER_RE, (match, tripleTag, singleTag) => {
    const tag = tripleTag ?? singleTag;
    return tag in values && values[tag] !== '' ? values[tag] : match;
  });
}

/** Every {tag} / {{{TAG}}} present in a template's subject + html, in first-seen order. */
export function extractPlaceholders(template: EmailTemplate): string[] {
  const found = new Set<string>();
  const re = new RegExp(PLACEHOLDER_RE);
  for (const source of [template.subject, template.html]) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(source))) found.add(m[1] ?? m[2]);
  }
  return Array.from(found);
}
