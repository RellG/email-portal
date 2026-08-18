// Direct REST calls to Resend for account-level resources (templates,
// broadcasts) that the `resend` npm SDK's send-focused surface doesn't
// cover. Requires RESEND_API_KEY to be a full_access key — a sending_access
// (restricted) key gets a 401 "restricted to only send emails" on every
// endpoint here.
const BASE = 'https://api.resend.com';

export class ResendApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function resendGet<T>(path: string): Promise<T> {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    throw new ResendApiError('RESEND_API_KEY is not configured on the server (.env.local)', 500);
  }

  const res = await fetch(`${BASE}${path}`, {
    headers: { Authorization: `Bearer ${apiKey}` },
  });

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    const hint =
      body.name === 'restricted_api_key'
        ? ' — RESEND_API_KEY needs to be a full_access key for this endpoint, not a sending_access one'
        : '';
    throw new ResendApiError(`${body.message ?? res.statusText}${hint}`, res.status);
  }

  return res.json();
}

export interface ResendTemplateSummary {
  id: string;
  name: string;
  alias: string | null;
  status: string;
  published_at: string | null;
}

export interface ResendTemplateDetail extends ResendTemplateSummary {
  from: string;
  subject: string;
  html: string;
  text: string | null;
  variables: { key: string; type: string; fallback_value: string | number | null }[];
}

export async function listResendTemplates(): Promise<ResendTemplateSummary[]> {
  const data = await resendGet<{ data: ResendTemplateSummary[] }>('/templates');
  return data.data;
}

export async function getResendTemplate(id: string): Promise<ResendTemplateDetail> {
  return resendGet<ResendTemplateDetail>(`/templates/${id}`);
}

export interface ResendBroadcastSummary {
  id: string;
  name: string;
  audience_id: string | null;
  segment_id: string | null;
  status: string;
  created_at: string;
  scheduled_at: string | null;
  sent_at: string | null;
}

export async function listResendBroadcasts(): Promise<ResendBroadcastSummary[]> {
  const data = await resendGet<{ data: ResendBroadcastSummary[] }>('/broadcasts');
  return data.data;
}
