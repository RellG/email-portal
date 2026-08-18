// Thin wrapper around Gemini's REST API — no SDK dependency, just fetch.
// Kept deliberately small: one call shape (JSON-mode draft generation),
// used only by app/api/compose/route.ts.
import { wrapInBrandShell } from './brand-shell';

const MODEL = 'gemini-flash-latest'; // alias Google keeps pointed at their current default flash model
const ENDPOINT = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`;

// Gemini writes *only* the message paragraphs, as plain strings — never full
// HTML documents. The surrounding layout comes from lib/brand-shell.ts
// deterministically; asking the model to reproduce that table-based markup
// itself would mean a broken header/footer some percentage of the time,
// which is worse than a plain email. See brand-shell.ts for why.
const SYSTEM_INSTRUCTION = `You draft short, professional emails to an existing client.
Write in plain, direct language — no marketing fluff, no over-the-top enthusiasm, no cold-outreach voice
(this recipient already knows and works with the sender).

Return ONLY the message body, broken into paragraphs — each array entry is one paragraph's plain text.
- No <p>, <div>, <table>, or any block-level tags — a paragraph's own text may still use <strong> or <br>.
- No greeting salutation boilerplate needed beyond what naturally fits ("Hi {client_name},") as its own paragraph if appropriate.
- No signature paragraph ("Best, {sender_name}") — that's added separately, don't repeat it.
If the request would plausibly reuse one of these placeholder tags, use the literal
{tag} syntax so the sender can fill it in per-recipient: {client_name}, {invoice_num},
{amount_due}, {due_date}, {project_name}. Don't invent other {tags}.
Keep it short — 2-4 paragraphs, unless the request clearly asks for more detail.`;

export interface ComposedDraft {
  subject: string;
  html: string;
}

/** Business context (from the Settings tab) folded into the system instruction below. */
export interface BusinessContext {
  senderName?: string | null;
  tone?: string | null;
  invoiceTerms?: string | null;
  notes?: string | null;
}

function buildSystemInstruction(context?: BusinessContext, memoryNotes?: string[]): string {
  const lines: string[] = [];
  if (context?.senderName) lines.push(`Sign emails from: ${context.senderName}.`);
  if (context?.tone) lines.push(`Preferred tone: ${context.tone}.`);
  if (context?.invoiceTerms) lines.push(`Standard invoice terms: ${context.invoiceTerms} — assume this unless the request says otherwise.`);
  if (context?.notes) lines.push(context.notes);

  let instruction = SYSTEM_INSTRUCTION;
  if (lines.length > 0) {
    instruction += `\n\nContext about the sender (from their settings — apply it, but the request below still wins on specifics):\n${lines.join('\n')}`;
  }
  if (memoryNotes && memoryNotes.length > 0) {
    instruction += `\n\nThings learned from past drafts (apply these too):\n${memoryNotes.map((n) => `- ${n}`).join('\n')}`;
  }
  return instruction;
}

export class GeminiError extends Error {}

interface RawDraft {
  subject: string;
  paragraphs: string[];
}

export async function composeEmailDraft(
  prompt: string,
  context?: BusinessContext,
  memoryNotes?: string[]
): Promise<ComposedDraft> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new GeminiError('GEMINI_API_KEY is not configured on the server (.env.local)');
  }

  const res = await fetch(`${ENDPOINT}?key=${apiKey}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      systemInstruction: { parts: [{ text: buildSystemInstruction(context, memoryNotes) }] },
      generationConfig: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: 'OBJECT',
          properties: {
            subject: { type: 'STRING' },
            paragraphs: { type: 'ARRAY', items: { type: 'STRING' } },
          },
          required: ['subject', 'paragraphs'],
        },
      },
    }),
  });

  if (!res.ok) {
    const body = await res.text();
    let message = body;
    try {
      message = JSON.parse(body).error?.message ?? body;
    } catch {
      // leave message as raw body
    }
    throw new GeminiError(`Gemini API error (${res.status}): ${message}`);
  }

  const data = await res.json();
  const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) {
    throw new GeminiError('Gemini returned no content (possibly blocked by safety filters)');
  }

  let draft: RawDraft;
  try {
    draft = JSON.parse(text);
  } catch {
    throw new GeminiError('Gemini response was not valid JSON despite responseSchema');
  }

  if (!draft.subject || !Array.isArray(draft.paragraphs) || draft.paragraphs.length === 0) {
    throw new GeminiError('Gemini response missing subject or paragraphs');
  }

  return {
    subject: draft.subject,
    html: wrapInBrandShell({ paragraphs: draft.paragraphs, senderName: context?.senderName }),
  };
}
