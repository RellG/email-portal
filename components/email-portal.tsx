'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Send, Clock, History, Loader2, CheckCircle2, XCircle, Sparkles, Settings as SettingsIcon, Megaphone, Brain, Trash2 } from 'lucide-react';
import { TEMPLATES, extractPlaceholders, fillPlaceholders, getTemplate } from '@/lib/templates';

interface Contact {
  email: string;
  name: string | null;
}

interface SendLogRow {
  id: number;
  to_email: string;
  subject: string;
  status: string;
  error: string | null;
  created_at: string;
}

interface ScheduledRow {
  id: number;
  to_email: string;
  subject: string;
  status: string;
  send_at: string;
}

interface BusinessSettings {
  senderName: string | null;
  tone: string | null;
  invoiceTerms: string | null;
  notes: string | null;
}

interface ResendTemplateSummary {
  id: string;
  name: string;
  alias: string | null;
}

interface BroadcastRow {
  id: string;
  name: string;
  segment_id: string | null;
  status: string;
  sent_at: string | null;
  scheduled_at: string | null;
}

interface MemoryEntry {
  id: number;
  content: string;
  created_at: string;
}

type Tab = 'compose' | 'logs' | 'broadcasts' | 'memory' | 'settings';

const STATUS_STYLES: Record<string, string> = {
  sent: 'bg-blue-500/10 text-blue-400',
  delivered: 'bg-green-500/10 text-green-400',
  bounced: 'bg-red-500/10 text-red-400',
  complained: 'bg-red-500/10 text-red-400',
  failed: 'bg-red-500/10 text-red-400',
  pending: 'bg-yellow-500/10 text-yellow-400',
  delayed: 'bg-yellow-500/10 text-yellow-400',
};

function StatusBadge({ status }: { status: string }) {
  return (
    <span
      className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${
        STATUS_STYLES[status] ?? 'bg-gray-500/10 text-gray-400'
      }`}
    >
      {status}
    </span>
  );
}

/** "2m ago" / "3h ago" / "5d ago", falling back to a plain date once it's old enough that "ago" stops being useful. */
function formatRelativeTime(dateStr: string): string {
  const date = new Date(dateStr);
  const seconds = Math.round((Date.now() - date.getTime()) / 1000);
  if (seconds < 5) return 'just now';
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days}d ago`;
  return date.toLocaleDateString();
}

/** "client_name" -> "Client Name", "COMPANY" -> "Company" — works for both this
 * app's snake_case tags and Resend's SHOUTING_CASE ones since it lowercases first. */
function humanizeTag(tag: string): string {
  return tag
    .toLowerCase()
    .split('_')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

// Resend-hosted templates share the dropdown with local ones but need an
// async fetch instead of a plain object lookup — prefixing the id lets one
// <select> and one templateId state cover both without a second control.
const RESEND_PREFIX = 'resend:';

export default function EmailPortal() {
  const [tab, setTab] = useState<Tab>('compose');
  const [templateId, setTemplateId] = useState<string>(TEMPLATES[0].id);
  const isResendTemplate = templateId.startsWith(RESEND_PREFIX);

  const [resendTemplates, setResendTemplates] = useState<ResendTemplateSummary[]>([]);
  const [loadingResendTemplate, setLoadingResendTemplate] = useState(false);
  const [resendTemplateError, setResendTemplateError] = useState<string | null>(null);

  const [values, setValues] = useState<Record<string, string>>({});
  const [to, setTo] = useState('');
  const [subject, setSubject] = useState(TEMPLATES[0].subject);
  const [html, setHtml] = useState(TEMPLATES[0].html);
  const [scheduleEnabled, setScheduleEnabled] = useState(false);

  // Based on the *current* subject/html, not the static template — an
  // AI-drafted or hand-edited body can introduce {tags} the selected
  // template never declared, and those still need a fill-in field.
  const placeholderTags = useMemo(
    () => extractPlaceholders({ id: '', name: '', subject, html }),
    [subject, html]
  );
  const [sendAt, setSendAt] = useState('');

  const [contacts, setContacts] = useState<Contact[]>([]);
  const [showContacts, setShowContacts] = useState(false);
  const debounceRef = useRef<ReturnType<typeof setTimeout>>();

  const [sending, setSending] = useState(false);
  const [result, setResult] = useState<
    | { ok: true; queued: boolean; to: string; subject: string; sentAt: Date }
    | { ok: false; message: string }
    | null
  >(null);

  const [aiPrompt, setAiPrompt] = useState('');
  const [composing, setComposing] = useState(false);
  const [composeError, setComposeError] = useState<string | null>(null);
  const [previewWidth, setPreviewWidth] = useState<'desktop' | 'mobile'>('desktop');

  // Load the published Resend template list once, for the dropdown.
  useEffect(() => {
    fetch('/api/resend-templates')
      .then((r) => r.json())
      .then((data) => setResendTemplates(data.templates ?? []))
      .catch(() => {
        // Dropdown just won't have the Resend group — not worth surfacing an error for.
      });
  }, []);

  // Re-seed subject/html whenever the picked template changes — local
  // templates resolve synchronously; a Resend one needs a fetch, handled by
  // the effect below instead. Placeholder *values* carry over either way.
  useEffect(() => {
    if (isResendTemplate) return;
    const t = getTemplate(templateId) ?? TEMPLATES[0];
    setSubject(t.subject);
    setHtml(t.html);
  }, [templateId, isResendTemplate]);

  useEffect(() => {
    if (!isResendTemplate) return;
    const id = templateId.slice(RESEND_PREFIX.length);
    setLoadingResendTemplate(true);
    setResendTemplateError(null);
    fetch(`/api/resend-templates/${id}`)
      .then((r) => r.json())
      .then((data) => {
        if (data.error) throw new Error(data.error);
        setSubject(data.subject);
        setHtml(data.html);
      })
      .catch((err) => setResendTemplateError(err instanceof Error ? err.message : 'Failed to load template'))
      .finally(() => setLoadingResendTemplate(false));
  }, [templateId, isResendTemplate]);

  // Pre-fill {sender_name} from the saved business context, once, without
  // stomping on anything the user's already typed into that field.
  useEffect(() => {
    fetch('/api/settings')
      .then((r) => r.json())
      .then((s: BusinessSettings) => {
        if (s.senderName) {
          setValues((v) => (v.sender_name ? v : { ...v, sender_name: s.senderName as string }));
        }
      })
      .catch(() => {
        // Settings are a convenience default, not critical — fail silently.
      });
  }, []);

  const filledSubject = fillPlaceholders(subject, values);
  const filledHtml = fillPlaceholders(html, values);

  function handleToChange(v: string) {
    setTo(v);
    setShowContacts(true);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(async () => {
      if (!v.trim()) return setContacts([]);
      try {
        const res = await fetch(`/api/contacts?q=${encodeURIComponent(v)}`);
        const data = await res.json();
        setContacts(data.contacts ?? []);
      } catch {
        // Autocomplete is a convenience, not critical — fail silently.
      }
    }, 200);
  }

  async function handleCompose() {
    if (!aiPrompt.trim()) return;
    setComposing(true);
    setComposeError(null);
    try {
      const res = await fetch('/api/compose', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt: aiPrompt }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Compose failed');
      // Don't touch templateId here — the effect that re-seeds subject/html
      // whenever templateId changes would immediately clobber this draft
      // with the template's own defaults on the next render.
      setSubject(data.subject);
      setHtml(data.html);
    } catch (err) {
      setComposeError(err instanceof Error ? err.message : 'Compose failed');
    } finally {
      setComposing(false);
    }
  }

  async function handleSend() {
    setSending(true);
    setResult(null);
    try {
      const res = await fetch('/api/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to,
          subject: filledSubject,
          html: filledHtml,
          templateId,
          sendAt: scheduleEnabled && sendAt ? new Date(sendAt).toISOString() : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Send failed');
      setResult({
        ok: true,
        queued: Boolean(data.queued),
        to,
        subject: filledSubject,
        sentAt: new Date(),
      });
    } catch (err) {
      setResult({ ok: false, message: err instanceof Error ? err.message : 'Send failed' });
    } finally {
      setSending(false);
    }
  }

  const canSend = !sending && Boolean(to) && Boolean(filledSubject) && !(scheduleEnabled && !sendAt);

  // Cmd/Ctrl+Enter to send from anywhere in the compose form — a plain Enter
  // is too easy to hit by accident while typing a paragraph in Body (HTML).
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (tab !== 'compose' || !(e.metaKey || e.ctrlKey) || e.key !== 'Enter') return;
      e.preventDefault();
      if (canSend) handleSend();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [tab, canSend]);

  /** Resets the compose form back to a blank slate — offered after a successful send. */
  function handleComposeAnother() {
    setTemplateId(TEMPLATES[0].id);
    setTo('');
    // Keep {sender_name} — it's the settings-derived default, not something
    // this particular email set, no reason to make the user re-fill it.
    setValues((v) => (v.sender_name ? { sender_name: v.sender_name } : ({} as Record<string, string>)));
    setScheduleEnabled(false);
    setSendAt('');
    setResult(null);
  }

  return (
    <div className="mx-auto max-w-6xl px-4 py-8">
      <header className="mb-6 flex flex-wrap items-center gap-3">
        <h1 className="text-xl font-semibold">Email Portal</h1>
        {/* w-full on mobile keeps this left-aligned on its own row instead of an
            orphaned ml-auto block; overflow-x-auto is the last-resort fallback if
            even icon-only tabs don't fit a very narrow screen. */}
        <nav className="flex w-full gap-1 overflow-x-auto rounded-lg border border-surface-border bg-surface-raised p-1 sm:ml-auto sm:w-auto">
          <TabButton active={tab === 'compose'} onClick={() => setTab('compose')} icon={Send} label="Compose" />
          <TabButton active={tab === 'logs'} onClick={() => setTab('logs')} icon={History} label="Logs" />
          <TabButton active={tab === 'broadcasts'} onClick={() => setTab('broadcasts')} icon={Megaphone} label="Broadcasts" />
          <TabButton active={tab === 'memory'} onClick={() => setTab('memory')} icon={Brain} label="Memory" />
          <TabButton active={tab === 'settings'} onClick={() => setTab('settings')} icon={SettingsIcon} label="Settings" />
        </nav>
      </header>

      {tab === 'settings' ? (
        <SettingsView />
      ) : tab === 'memory' ? (
        <MemoryView />
      ) : tab === 'broadcasts' ? (
        <BroadcastsView />
      ) : tab === 'compose' ? (
        <div className="grid gap-6 lg:grid-cols-2">
          <section className="space-y-4">
            <Field label="Compose with AI">
              <div className="flex gap-2">
                <input
                  value={aiPrompt}
                  onChange={(e) => setAiPrompt(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !composing) handleCompose();
                  }}
                  placeholder="e.g. Tell the client their site launch is delayed a week, keep it brief and reassuring"
                  className="w-full rounded-md border border-surface-border bg-surface-raised px-3 py-2 text-sm"
                />
                <button
                  type="button"
                  onClick={handleCompose}
                  disabled={composing || !aiPrompt.trim()}
                  className="flex items-center gap-1.5 whitespace-nowrap rounded-md bg-purple-600 px-3 py-2 text-sm font-medium disabled:opacity-50"
                >
                  {composing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                  Draft
                </button>
              </div>
              {composeError && <p className="mt-1.5 text-xs text-red-400">{composeError}</p>}
              <p className="mt-1.5 text-xs text-gray-500">
                Fills in Subject and Body below — review before sending. Uses Gemini; nothing is sent yet.
              </p>
            </Field>

            <SectionHeader>Recipient</SectionHeader>

            <Field label="To">
              <div className="relative">
                <input
                  value={to}
                  onChange={(e) => handleToChange(e.target.value)}
                  onFocus={() => setShowContacts(true)}
                  onBlur={() => setTimeout(() => setShowContacts(false), 100)}
                  placeholder="client@example.com"
                  className="w-full rounded-md border border-surface-border bg-surface-raised px-3 py-2 text-sm"
                />
                {showContacts && contacts.length > 0 && (
                  <ul className="absolute z-10 mt-1 w-full rounded-md border border-surface-border bg-surface-raised shadow-lg">
                    {contacts.map((c) => (
                      <li key={c.email}>
                        <button
                          type="button"
                          onClick={() => {
                            setTo(c.email);
                            setShowContacts(false);
                          }}
                          className="block w-full px-3 py-2 text-left text-sm hover:bg-surface"
                        >
                          <span className="mono">{c.email}</span>
                          {c.name && <span className="ml-2 text-xs text-gray-400">{c.name}</span>}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </Field>

            <SectionHeader>Content</SectionHeader>

            <Field label="Template">
              <select
                value={templateId}
                onChange={(e) => setTemplateId(e.target.value)}
                className="w-full rounded-md border border-surface-border bg-surface-raised px-3 py-2 text-sm"
              >
                <optgroup label="This portal">
                  {TEMPLATES.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </optgroup>
                {resendTemplates.length > 0 && (
                  <optgroup label="Resend templates">
                    {resendTemplates.map((t) => (
                      <option key={t.id} value={`${RESEND_PREFIX}${t.id}`}>
                        {t.name}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>
              {loadingResendTemplate && (
                <p className="mt-1.5 flex items-center gap-1.5 text-xs text-gray-500">
                  <Loader2 className="h-3 w-3 animate-spin" /> Loading from Resend…
                </p>
              )}
              {resendTemplateError && <p className="mt-1.5 text-xs text-red-400">{resendTemplateError}</p>}
              {isResendTemplate && !loadingResendTemplate && !resendTemplateError && (
                <p className="mt-1.5 text-xs text-gray-500">
                  Uses Resend&apos;s <span className="mono">{'{{{VAR}}}'}</span> variables — same fill-in
                  fields below as this portal&apos;s own templates.
                </p>
              )}
            </Field>

            <Field label="Subject">
              <input
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                className="w-full rounded-md border border-surface-border bg-surface-raised px-3 py-2 text-sm"
              />
            </Field>

            <Field label="Body (HTML)">
              <textarea
                value={html}
                onChange={(e) => setHtml(e.target.value)}
                rows={12}
                className="mono w-full rounded-md border border-surface-border bg-surface-raised px-3 py-2 text-xs"
              />
            </Field>

            {placeholderTags.length > 0 && (
              <Field label="Placeholders">
                <div className="grid grid-cols-2 gap-2">
                  {placeholderTags.map((tag) => (
                    <div key={tag}>
                      <label className="mb-0.5 block text-[11px] text-gray-500">{humanizeTag(tag)}</label>
                      <input
                        value={values[tag] ?? ''}
                        onChange={(e) => setValues((v) => ({ ...v, [tag]: e.target.value }))}
                        placeholder={`{${tag}}`}
                        className="mono w-full rounded-md border border-surface-border bg-surface-raised px-3 py-2 text-xs"
                      />
                    </div>
                  ))}
                </div>
              </Field>
            )}

            <SectionHeader>Delivery</SectionHeader>

            <Field label="Schedule">
              <div className="flex items-center gap-3">
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={scheduleEnabled}
                    onChange={(e) => setScheduleEnabled(e.target.checked)}
                  />
                  Send later
                </label>
                {scheduleEnabled && (
                  <input
                    type="datetime-local"
                    value={sendAt}
                    onChange={(e) => setSendAt(e.target.value)}
                    className="rounded-md border border-surface-border bg-surface-raised px-3 py-2 text-sm"
                  />
                )}
              </div>
            </Field>

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={handleSend}
                disabled={!canSend}
                className="flex items-center gap-2 rounded-md bg-blue-600 px-4 py-2 text-sm font-medium disabled:opacity-50"
              >
                {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                {scheduleEnabled ? 'Schedule' : 'Send'}
              </button>
              <span className="text-xs text-gray-500">
                <kbd className="mono rounded border border-surface-border bg-surface-raised px-1">⌘/Ctrl</kbd>{' '}
                +{' '}
                <kbd className="mono rounded border border-surface-border bg-surface-raised px-1">Enter</kbd>
              </span>
            </div>

            {result?.ok && (
              <div className="rounded-md border border-green-800 bg-green-950/40 p-3 text-sm">
                <p className="flex items-center gap-2 font-medium text-green-400">
                  <CheckCircle2 className="h-4 w-4" />
                  {result.queued ? 'Scheduled' : 'Sent'}
                </p>
                <dl className="mt-2 space-y-0.5 text-gray-300">
                  <div className="flex gap-1.5">
                    <dt className="text-gray-500">To:</dt>
                    <dd className="mono">{result.to}</dd>
                  </div>
                  <div className="flex gap-1.5">
                    <dt className="text-gray-500">Subject:</dt>
                    <dd>{result.subject}</dd>
                  </div>
                  <div className="flex gap-1.5">
                    <dt className="text-gray-500">{result.queued ? 'Queued at:' : 'Sent at:'}</dt>
                    <dd>{result.sentAt.toLocaleString()}</dd>
                  </div>
                </dl>
                <button
                  type="button"
                  onClick={handleComposeAnother}
                  className="mt-3 text-xs font-medium text-blue-400 hover:text-blue-300"
                >
                  Compose another →
                </button>
              </div>
            )}

            {result && !result.ok && (
              <p className="flex items-center gap-2 text-sm text-red-400">
                <XCircle className="h-4 w-4" />
                {result.message}
              </p>
            )}
          </section>

          <section>
            <div className="mb-2 flex items-center justify-between">
              <p className="text-sm text-gray-400">Live preview</p>
              {/* The branded shell is a real 600px-wide email table — most recipients
                  read on a phone, so checking it at phone width here beats finding out
                  after a real send. */}
              <div className="flex gap-1 rounded-md border border-surface-border bg-surface-raised p-0.5">
                <button
                  type="button"
                  onClick={() => setPreviewWidth('desktop')}
                  className={`rounded px-2 py-0.5 text-xs ${
                    previewWidth === 'desktop' ? 'bg-blue-600 text-white' : 'text-gray-400 hover:text-gray-200'
                  }`}
                >
                  Desktop
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewWidth('mobile')}
                  className={`rounded px-2 py-0.5 text-xs ${
                    previewWidth === 'mobile' ? 'bg-blue-600 text-white' : 'text-gray-400 hover:text-gray-200'
                  }`}
                >
                  Mobile
                </button>
              </div>
            </div>
            <div
              className={`rounded-md border border-surface-border bg-white p-4 ${
                previewWidth === 'mobile' ? 'mx-auto max-w-[375px]' : ''
              }`}
            >
              <p className="mb-3 border-b border-gray-200 pb-2 text-sm text-gray-600">
                <strong>Subject:</strong> {filledSubject || <em>(empty)</em>}
              </p>
              <div dangerouslySetInnerHTML={{ __html: filledHtml }} />
            </div>
          </section>
        </div>
      ) : (
        <LogsView />
      )}
    </div>
  );
}

function TabButton({
  active,
  onClick,
  icon: Icon,
  label,
}: {
  active: boolean;
  onClick: () => void;
  icon: typeof Send;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex shrink-0 items-center gap-1.5 rounded-md px-3 py-1.5 text-sm ${
        active ? 'bg-blue-600 text-white' : 'text-gray-400 hover:text-gray-200'
      }`}
    >
      <Icon className="h-3.5 w-3.5" />
      {/* Icon-only below sm — five full labels plus the header logo/title don't
          fit a phone-width row otherwise. */}
      <span className="hidden sm:inline">{label}</span>
    </button>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="mb-1 block text-xs font-medium uppercase tracking-wide text-gray-400">{label}</label>
      {children}
    </div>
  );
}

/** Breaks the long Compose field stack into named sections (Recipient / Content / Delivery)
 * so it reads as a form with structure, not one undifferentiated wall of inputs. */
function SectionHeader({ children }: { children: React.ReactNode }) {
  return (
    <h2 className="border-t border-surface-border pt-4 text-xs font-semibold uppercase tracking-wider text-gray-500">
      {children}
    </h2>
  );
}

function SettingsView() {
  const [settings, setSettings] = useState<BusinessSettings>({
    senderName: '',
    tone: '',
    invoiceTerms: '',
    notes: '',
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    fetch('/api/settings')
      .then((r) => r.json())
      .then((s: BusinessSettings) => setSettings(s))
      .finally(() => setLoading(false));
  }, []);

  async function handleSave() {
    setSaving(true);
    setSaved(false);
    try {
      await fetch('/api/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(settings),
      });
      setSaved(true);
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <Loader2 className="h-5 w-5 animate-spin text-gray-400" />;

  return (
    <div className="max-w-xl space-y-4">
      <p className="text-sm text-gray-400">
        This context is folded into every "Compose with AI" draft — the model applies it
        automatically, on top of whatever you type into the prompt box.
      </p>

      <Field label="Sign-off name">
        <input
          value={settings.senderName ?? ''}
          onChange={(e) => setSettings((s) => ({ ...s, senderName: e.target.value }))}
          placeholder="Terell Reynolds"
          className="w-full rounded-md border border-surface-border bg-surface-raised px-3 py-2 text-sm"
        />
        <p className="mt-1 text-xs text-gray-500">Also pre-fills the {'{sender_name}'} placeholder on Compose.</p>
      </Field>

      <Field label="Preferred tone">
        <input
          value={settings.tone ?? ''}
          onChange={(e) => setSettings((s) => ({ ...s, tone: e.target.value }))}
          placeholder="e.g. friendly but professional, concise"
          className="w-full rounded-md border border-surface-border bg-surface-raised px-3 py-2 text-sm"
        />
      </Field>

      <Field label="Standard invoice terms">
        <input
          value={settings.invoiceTerms ?? ''}
          onChange={(e) => setSettings((s) => ({ ...s, invoiceTerms: e.target.value }))}
          placeholder="e.g. Net 15"
          className="w-full rounded-md border border-surface-border bg-surface-raised px-3 py-2 text-sm"
        />
      </Field>

      <Field label="Notes">
        <textarea
          value={settings.notes ?? ''}
          onChange={(e) => setSettings((s) => ({ ...s, notes: e.target.value }))}
          placeholder="Anything else worth knowing when drafting a client email — the kind of work you do, recurring clients, things to avoid saying, etc."
          rows={5}
          className="w-full rounded-md border border-surface-border bg-surface-raised px-3 py-2 text-sm"
        />
      </Field>

      <button
        type="button"
        onClick={handleSave}
        disabled={saving}
        className="flex items-center gap-2 rounded-md bg-blue-600 px-4 py-2 text-sm font-medium disabled:opacity-50"
      >
        {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCircle2 className="h-4 w-4" />}
        Save
      </button>
      {saved && <p className="text-sm text-green-400">Saved.</p>}
    </div>
  );
}

function MemoryView() {
  const [entries, setEntries] = useState<MemoryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [newNote, setNewNote] = useState('');
  const [adding, setAdding] = useState(false);
  const [added, setAdded] = useState(false);

  function load() {
    return fetch('/api/memory')
      .then((r) => r.json())
      .then((data) => setEntries(data.memory ?? []));
  }

  useEffect(() => {
    load().finally(() => setLoading(false));
  }, []);

  async function handleAdd() {
    if (!newNote.trim()) return;
    setAdding(true);
    try {
      await fetch('/api/memory', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: newNote.trim() }),
      });
      setNewNote('');
      await load();
      // Auto-dismiss, unlike Settings' "Saved." — this action repeats often
      // (one note at a time), so a confirmation that lingers forever would
      // just accumulate as clutter above a growing list.
      setAdded(true);
      setTimeout(() => setAdded(false), 2000);
    } finally {
      setAdding(false);
    }
  }

  async function handleDelete(id: number) {
    await fetch(`/api/memory/${id}`, { method: 'DELETE' });
    await load();
  }

  return (
    <div className="max-w-xl space-y-4">
      <p className="text-sm text-gray-400">
        Short notes the Compose-with-AI agent applies to every draft, on top of Settings. Add
        things as you notice them — corrections, client-specific quirks, phrasing to avoid.
      </p>

      <div className="flex gap-2">
        <input
          value={newNote}
          onChange={(e) => setNewNote(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !adding) handleAdd();
          }}
          placeholder='e.g. "Client Acme Co prefers very short emails" or "Never mention discounts unprompted"'
          className="w-full rounded-md border border-surface-border bg-surface-raised px-3 py-2 text-sm"
        />
        <button
          type="button"
          onClick={handleAdd}
          disabled={adding || !newNote.trim()}
          className="flex items-center gap-1.5 whitespace-nowrap rounded-md bg-blue-600 px-3 py-2 text-sm font-medium disabled:opacity-50"
        >
          {adding ? <Loader2 className="h-4 w-4 animate-spin" /> : <Brain className="h-4 w-4" />}
          Add
        </button>
      </div>
      {added && (
        <p className="flex items-center gap-1.5 text-sm text-green-400">
          <CheckCircle2 className="h-4 w-4" /> Added.
        </p>
      )}

      {loading ? (
        <Loader2 className="h-5 w-5 animate-spin text-gray-400" />
      ) : entries.length === 0 ? (
        <p className="text-sm text-gray-500">Nothing taught yet.</p>
      ) : (
        <ul className="space-y-2">
          {entries.map((e) => (
            <li
              key={e.id}
              className="flex items-start justify-between gap-3 rounded-md border border-surface-border bg-surface-raised px-3 py-2 text-sm"
            >
              <span>{e.content}</span>
              <button
                type="button"
                onClick={() => handleDelete(e.id)}
                className="shrink-0 text-gray-500 hover:text-red-400"
                aria-label="Delete"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function BroadcastsView() {
  const [broadcasts, setBroadcasts] = useState<BroadcastRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/broadcasts')
      .then((r) => r.json())
      .then((data) => {
        if (data.error) throw new Error(data.error);
        setBroadcasts(data.broadcasts ?? []);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load broadcasts'))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <Loader2 className="h-5 w-5 animate-spin text-gray-400" />;
  if (error) return <p className="text-sm text-red-400">{error}</p>;

  return (
    <div>
      <p className="mb-4 text-sm text-gray-400">
        History from the shared Resend account — view only. This portal doesn&apos;t create or
        send broadcasts; that&apos;s a one-to-many send with no easy undo, kept separate from this
        1:1 client-email tool.
      </p>
      {broadcasts.length === 0 ? (
        <p className="text-sm text-gray-500">No broadcasts yet.</p>
      ) : (
        <div className="overflow-x-auto rounded-md border border-surface-border">
          <table className="w-full text-left text-sm">
            <thead className="bg-surface-raised text-xs uppercase text-gray-400">
              <tr>
                <th className="px-3 py-2">Name</th>
                <th className="px-3 py-2">Status</th>
                <th className="px-3 py-2">Sent</th>
              </tr>
            </thead>
            <tbody>
              {broadcasts.map((b) => (
                <tr key={b.id} className="border-t border-surface-border">
                  <td className="px-3 py-2">{b.name}</td>
                  <td className="px-3 py-2">
                    <StatusBadge status={b.status} />
                  </td>
                  <td className="px-3 py-2 text-gray-400">{b.sent_at ? formatRelativeTime(b.sent_at) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function LogsView() {
  const [sent, setSent] = useState<SendLogRow[]>([]);
  const [scheduled, setScheduled] = useState<ScheduledRow[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetch('/api/logs')
      .then((r) => r.json())
      .then((data) => {
        setSent(data.sent ?? []);
        setScheduled(data.scheduled ?? []);
      })
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <Loader2 className="h-5 w-5 animate-spin text-gray-400" />;

  return (
    <div className="space-y-8">
      <div>
        <h2 className="mb-2 flex items-center gap-2 text-sm font-medium text-gray-300">
          <Clock className="h-4 w-4" /> Scheduled ({scheduled.length})
        </h2>
        <LogTable
          rows={scheduled.map((r) => ({ id: r.id, to: r.to_email, subject: r.subject, status: r.status, when: r.send_at }))}
        />
      </div>
      <div>
        <h2 className="mb-2 flex items-center gap-2 text-sm font-medium text-gray-300">
          <History className="h-4 w-4" /> Send history ({sent.length})
        </h2>
        <LogTable
          rows={sent.map((r) => ({ id: r.id, to: r.to_email, subject: r.subject, status: r.status, when: r.created_at }))}
        />
      </div>
    </div>
  );
}

function LogTable({ rows }: { rows: { id: number; to: string; subject: string; status: string; when: string }[] }) {
  if (rows.length === 0) return <p className="text-sm text-gray-500">Nothing yet.</p>;
  return (
    <div className="overflow-x-auto rounded-md border border-surface-border">
      <table className="w-full text-left text-sm">
        <thead className="bg-surface-raised text-xs uppercase text-gray-400">
          <tr>
            <th className="px-3 py-2">To</th>
            <th className="px-3 py-2">Subject</th>
            <th className="px-3 py-2">Status</th>
            <th className="px-3 py-2">When</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="border-t border-surface-border">
              <td className="mono px-3 py-2">{r.to}</td>
              <td className="px-3 py-2">{r.subject}</td>
              <td className="px-3 py-2">
                <StatusBadge status={r.status} />
              </td>
              <td className="px-3 py-2 text-gray-400" title={new Date(r.when).toLocaleString()}>
                {formatRelativeTime(r.when)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
