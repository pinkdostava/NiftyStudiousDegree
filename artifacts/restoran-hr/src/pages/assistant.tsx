import { useEffect, useRef, useState, type FormEvent } from 'react';
import { askHrAssistant } from '@workspace/api-client-react';
import { Bot, Send, ShieldCheck, Sparkles, Trash2 } from 'lucide-react';
import { useWs } from '@/components/app-shell';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { PageHeader, Panel } from '@/components/common';
import { currentMonth, monthLabel } from '@/lib/hr';

type ChatMessage = { role: 'user' | 'assistant'; content: string };

const SUGGESTIONS = [
  'Uporedi ukupne sate, noćni rad i prekovremene sa prethodnim mesecom.',
  'Napravi pregled plata po sektorima i objasni najveće razlike.',
  'Ko ima najviše manjka sati i koliko iznosi razlika?',
  'Sažmi godišnje kretanje sati i odsustava.',
];

function readableError(error: unknown) {
  const candidate = error as { data?: { error?: string }; message?: string };
  return candidate?.data?.error || candidate?.message || 'Asistent trenutno nije dostupan. Pokušajte ponovo.';
}

export default function AssistantPage() {
  const ws = useWs();
  const [month, setMonth] = useState(currentMonth());
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, loading]);

  async function sendMessage(event?: FormEvent, suggestedText?: string) {
    event?.preventDefault();
    const content = (suggestedText ?? draft).trim();
    if (!content || loading) return;
    const nextMessages: ChatMessage[] = [...messages, { role: 'user' as const, content }].slice(-10);
    setMessages(nextMessages);
    setDraft('');
    setError('');
    setLoading(true);
    try {
      const response = await askHrAssistant({ month, messages: nextMessages });
      setMessages(current => [...current, { role: 'assistant', content: response.answer }]);
    } catch (requestError) {
      setError(readableError(requestError));
    } finally {
      setLoading(false);
    }
  }

  function changeMonth(value: string) {
    setMonth(value);
    setMessages([]);
    setError('');
  }

  if (ws.role !== 'owner') {
    return (
      <div className="mx-auto max-w-2xl py-12 text-center">
        <ShieldCheck className="mx-auto h-8 w-8 text-muted-foreground" />
        <h1 className="mt-4 text-xl font-semibold">Dostupno samo vlasniku</h1>
        <p className="mt-2 text-sm text-muted-foreground">AI izveštaji mogu da sadrže poverljive finansijske podatke.</p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Analitika uz AI"
        title="AI izveštaji"
        subtitle="Postavljajte pitanja o evidenciji zaposlenih, rasporedu, odsustvima, ugovorima i obračunima."
        actions={
          <div className="flex items-center gap-2">
            <label htmlFor="assistant-month" className="sr-only">Mesec izveštaja</label>
            <input
              id="assistant-month"
              type="month"
              value={month}
              onChange={event => changeMonth(event.target.value)}
              className="h-9 rounded-md border bg-background px-3 text-sm"
              data-testid="input-assistant-month"
            />
            {messages.length > 0 && (
              <Button variant="outline" size="sm" onClick={() => { setMessages([]); setError(''); }} data-testid="button-clear-chat">
                <Trash2 className="mr-1.5 h-4 w-4" /> Novi razgovor
              </Button>
            )}
          </div>
        }
      />

      <Panel className="overflow-hidden">
        <div className="flex items-start gap-3 border-b bg-primary/[0.035] p-4 md:p-5">
          <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
            <Sparkles className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="font-semibold">Pitajte o HR podacima</div>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              Izabrani mesec {monthLabel(month)} je podrazumevani period; tražite i istoriju ili podatke o konkretnom zaposlenom.
            </p>
          </div>
        </div>

        <div className="min-h-[340px] max-h-[58vh] space-y-4 overflow-y-auto p-4 md:p-6" aria-live="polite" aria-label="Razgovor sa AI asistentom">
          {messages.length === 0 && (
            <div className="mx-auto max-w-2xl py-5">
              <div className="mb-4 flex items-center gap-2 text-sm font-medium">
                <Bot className="h-4 w-4 text-primary" /> Primeri pitanja
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                {SUGGESTIONS.map(prompt => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => void sendMessage(undefined, prompt)}
                    disabled={loading}
                    className="rounded-xl border bg-card p-3 text-left text-sm transition-colors hover:border-primary/40 hover:bg-primary/[0.025] disabled:opacity-50"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((message, index) => (
            <div key={`${message.role}-${index}`} className={`flex gap-3 ${message.role === 'user' ? 'justify-end' : 'justify-start'}`}>
              {message.role === 'assistant' && (
                <div className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                  <Bot className="h-4 w-4" />
                </div>
              )}
              <div className={`max-w-[88%] rounded-2xl px-4 py-3 text-sm leading-relaxed ${message.role === 'user' ? 'bg-primary text-primary-foreground' : 'border bg-card'}`}>
                <div className="whitespace-pre-wrap break-words">{message.content}</div>
              </div>
            </div>
          ))}
          {loading && (
            <div className="flex items-center gap-3 text-sm text-muted-foreground" role="status">
              <div className="grid h-8 w-8 place-items-center rounded-lg bg-primary/10 text-primary"><Bot className="h-4 w-4" /></div>
              Pretražujem podatke i pripremam odgovor…
            </div>
          )}
          {error && <div className="ml-11 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive" role="alert">{error}</div>}
          <div ref={endRef} />
        </div>

        <form onSubmit={event => void sendMessage(event)} className="border-t p-3 md:p-4">
          <div className="flex items-end gap-2">
            <label htmlFor="assistant-message" className="sr-only">Vaše pitanje</label>
            <Textarea
              id="assistant-message"
              value={draft}
              onChange={event => setDraft(event.target.value)}
              placeholder="Npr. prikaži sve podatke iz profila zaposlenog…"
              className="min-h-[48px] max-h-36 resize-y"
              maxLength={3000}
              disabled={loading}
              data-testid="textarea-assistant-message"
            />
            <Button type="submit" disabled={loading || !draft.trim()} aria-label="Pošalji pitanje" data-testid="button-send-assistant">
              <Send className="h-4 w-4" /><span className="hidden sm:inline">Pošalji</span>
            </Button>
          </div>
          <div className="mt-2 flex flex-col gap-1 text-[11px] leading-relaxed text-muted-foreground sm:flex-row sm:items-start sm:justify-between">
              <span>Razgovor se čuva samo dok je ova stranica otvorena.</span>
            <span className="sm:max-w-[65%] sm:text-right">
              U zavisnosti od pitanja, relevantni HR podaci — uključujući imena, kontakt, račune, zarade, odsustva, ugovore, napomene i podatke o dokumentima — šalju se OpenAI-ju preko Replit integracije. Sadržaj privatnih fajlova i fotografije se ne šalju. Korišćenje se obračunava kroz Replit integraciju. Asistent ne menja evidenciju.
            </span>
          </div>
        </form>
      </Panel>
    </div>
  );
}
