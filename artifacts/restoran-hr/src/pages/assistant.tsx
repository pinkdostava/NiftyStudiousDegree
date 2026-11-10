import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useAskHrAssistant, type HrAssistantMessage } from '@workspace/api-client-react';
import { Bot, LoaderCircle, MessageSquareText, RotateCcw, Send, ShieldCheck, Sparkles, UserRound } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { useWs } from '@/components/app-shell';
import { EmptyBlock, PageHeader, Panel } from '@/components/common';
import { errorMessage } from '@/lib/hr';

type ChatMessage = {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  period?: string | null;
};

const OWNER_PROMPTS = [
  'Ko radi danas i u kojim sektorima?',
  'Koliko su planirani i stvarni sati za ovaj mesec?',
  'Prikaži pregled slobodnih dana i odsustava za ovaj mesec.',
  'Kolika je interna procena zarade za ovaj mesec?',
];

const MANAGER_PROMPTS = [
  'Ko radi danas i u kojim sektorima?',
  'Koliko planiranih i stvarnih sati ima ovaj mesec?',
  'Prikaži prekovremene sate i manjak po sektorima.',
  'Koliko je slobodnih dana i odsustava evidentirano ovog meseca?',
];

function errorText(error: unknown) {
  const value = error as { status?: number; data?: { error?: string } } | null;
  const status = value?.status;
  const detail = value?.data?.error;
  if (status === 503) {
    return detail || 'Asistent nije konfigurisan. Vlasnik treba da doda ANTHROPIC_API_KEY u Replit Secrets; ostatak aplikacije radi normalno.';
  }
  if (status === 429) return detail || 'Previše pitanja je poslato za kratko vreme. Sačekajte minut pa pokušajte ponovo.';
  return errorMessage(error);
}

function MessageBubble({ message }: { message: ChatMessage }) {
  const fromAssistant = message.role === 'assistant';
  return (
    <div className={`flex gap-3 ${fromAssistant ? '' : 'flex-row-reverse'}`} data-testid={`chat-message-${message.role}`}>
      <div className={`grid h-8 w-8 shrink-0 place-items-center rounded-full ${fromAssistant ? 'bg-primary/10 text-primary' : 'bg-muted text-muted-foreground'}`}>
        {fromAssistant ? <Bot className="h-4 w-4" /> : <UserRound className="h-4 w-4" />}
      </div>
      <div className={`min-w-0 max-w-[88%] rounded-2xl px-4 py-3 text-sm leading-6 shadow-sm ${fromAssistant ? 'rounded-tl-md border bg-card' : 'rounded-tr-md bg-primary text-primary-foreground'}`}>
        <p className="whitespace-pre-wrap break-words">{message.content}</p>
        {fromAssistant && message.period && (
          <div className="mt-2 border-t border-border/70 pt-2 text-xs text-muted-foreground" data-testid="text-assistant-period">
            Period podataka: {message.period}
          </div>
        )}
      </div>
    </div>
  );
}

export default function AssistantPage() {
  const ws = useWs();
  const assistant = useAskHrAssistant();
  const [question, setQuestion] = useState('');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [requestError, setRequestError] = useState('');
  const listEndRef = useRef<HTMLDivElement>(null);
  const isOwner = ws.role === 'owner';
  const suggestions = isOwner ? OWNER_PROMPTS : MANAGER_PROMPTS;

  useEffect(() => {
    listEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, assistant.isPending]);

  if (ws.role !== 'owner' && ws.role !== 'manager') {
    return (
      <EmptyBlock
        title="Asistent nije dostupan za ovu ulogu"
        text="AI asistent je dostupan samo vlasniku i menadžeru."
      />
    );
  }

  const sendQuestion = async (value: string) => {
    const trimmed = value.trim();
    if (!trimmed || assistant.isPending) return;
    const previousQuestion = messages.filter(message => message.role === 'user').at(-1)?.content;
    setQuestion('');
    setRequestError('');
    setMessages(current => [...current, {
      id: `${Date.now()}-user`,
      role: 'user',
      content: trimmed,
    }]);
    try {
      const result: HrAssistantMessage = await assistant.mutateAsync({
        data: {
          question: trimmed,
          ...(previousQuestion ? { previousQuestion: previousQuestion.slice(0, 1000) } : {}),
        },
      });
      setMessages(current => [...current, {
        id: `${Date.now()}-assistant`,
        role: 'assistant',
        content: result.answer,
        period: result.period,
      }]);
    } catch (error) {
      setRequestError(errorText(error));
    }
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    void sendQuestion(question);
  };

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader
        eyebrow="Restoran HR · samo za ovlašćene"
        title="AI asistent"
        subtitle="Postavite pitanje o rasporedu, satima, odsustvima i sektorima. Odgovori se zasnivaju na podacima koje proveravaju serverski alati."
        actions={messages.length > 0 ? (
          <Button variant="outline" size="sm" disabled={assistant.isPending} onClick={() => { setMessages([]); setRequestError(''); }} data-testid="button-clear-assistant-chat">
            <RotateCcw className="h-3.5 w-3.5" /> Novi razgovor
          </Button>
        ) : undefined}
      />

      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <div className="flex items-start gap-2.5 rounded-xl border bg-card px-3.5 py-3 text-xs text-muted-foreground">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
          <span>Zaštićeno prijavom. Čet je dostupan vlasniku i menadžeru.</span>
        </div>
        <div className="flex items-start gap-2.5 rounded-xl border bg-card px-3.5 py-3 text-xs text-muted-foreground">
          <MessageSquareText className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
          <span>Asistent samo čita. Ne menja raspored, zaposlene, odsustva ni obračune.</span>
        </div>
        <div className="flex items-start gap-2.5 rounded-xl border bg-card px-3.5 py-3 text-xs text-muted-foreground">
          <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-violet-600" />
          <span>{isOwner ? 'Vlasnički iznosi su dostupni samo vama.' : 'Iznose plata i satnica vidi samo vlasnik.'} Samo relevantni rezultati šalju se Claude API-ju; razgovor se ne čuva trajno.</span>
        </div>
      </div>

      <Panel className="overflow-hidden" bodyClass="p-0">
        <div className="flex min-h-[360px] max-h-[min(62vh,680px)] flex-col overflow-y-auto bg-muted/20 p-4 sm:p-6" aria-live="polite" data-testid="assistant-message-list">
          {messages.length === 0 ? (
            <div className="m-auto w-full max-w-xl py-8 text-center">
              <div className="mx-auto grid h-12 w-12 place-items-center rounded-2xl bg-primary/10 text-primary">
                <Bot className="h-6 w-6" />
              </div>
              <h2 className="mt-4 font-display text-lg font-semibold">Kako mogu da pomognem?</h2>
              <p className="mt-1 text-sm text-muted-foreground">Pitajte za konkretan datum, mesec, zaposlenog ili sektor.</p>
              <div className="mt-5 grid gap-2 text-left sm:grid-cols-2">
                {suggestions.map(prompt => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => void sendQuestion(prompt)}
                    disabled={assistant.isPending}
                    className="rounded-xl border bg-card px-3.5 py-3 text-sm leading-5 transition-colors hover:border-primary/40 hover:bg-accent/50 disabled:opacity-50"
                    data-testid="button-assistant-suggestion"
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {messages.map(message => <MessageBubble key={message.id} message={message} />)}
              {assistant.isPending && (
                <div className="flex gap-3" role="status" data-testid="status-assistant-thinking">
                  <div className="grid h-8 w-8 place-items-center rounded-full bg-primary/10 text-primary"><Bot className="h-4 w-4" /></div>
                  <div className="flex items-center gap-2 rounded-2xl rounded-tl-md border bg-card px-4 py-3 text-sm text-muted-foreground">
                    <LoaderCircle className="h-4 w-4 animate-spin" /> Proveravam podatke u aplikaciji…
                  </div>
                </div>
              )}
              <div ref={listEndRef} />
            </div>
          )}
        </div>

        {requestError && (
          <div className="mx-4 mt-3 rounded-lg border border-destructive/25 bg-destructive/5 px-3.5 py-3 text-sm text-destructive sm:mx-6" role="alert" data-testid="error-assistant-request">
            {requestError}
          </div>
        )}

        <form onSubmit={submit} className="border-t bg-card p-3 sm:p-4">
          <label htmlFor="assistant-question" className="sr-only">Pitanje za AI asistenta</label>
          <div className="flex items-end gap-2">
            <Textarea
              id="assistant-question"
              rows={2}
              maxLength={2000}
              value={question}
              onChange={event => setQuestion(event.target.value)}
              placeholder="Napišite pitanje o zaposlenima, rasporedu, satima ili odsustvima…"
              className="max-h-36 min-h-[52px] resize-y text-sm"
              disabled={assistant.isPending}
              data-testid="input-assistant-question"
            />
            <Button type="submit" className="h-[52px] shrink-0 px-4" disabled={assistant.isPending || !question.trim()} data-testid="button-send-assistant-question">
              {assistant.isPending ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
              <span className="hidden sm:inline">Pošalji</span>
            </Button>
          </div>
          <p className="mt-2 text-[11px] text-muted-foreground">Ne unosite lozinke, PIN-ove ni druge pristupne podatke.</p>
        </form>
      </Panel>
    </div>
  );
}
