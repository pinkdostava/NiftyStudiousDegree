import { useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle, Bot, CalendarDays, Check, LoaderCircle, Send, ShieldAlert,
  Sparkles, UserRound,
} from 'lucide-react';
import {
  usePlanHrAssistant,
  type HrAssistantAction,
  type HrAssistantMessage,
  type Workspace,
} from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { Textarea } from '@/components/ui/textarea';
import { useHrMutations } from '@/hooks/use-hr';
import { errorMessage, fullName } from '@/lib/hr';

type Turn = HrAssistantMessage & { actions?: HrAssistantAction[] };
type Preview =
  | { kind: 'schedule'; summary: string; issue?: string; data?: {
      employeeId: string; date: string; departmentId: string; shiftTypeId: string;
      plannedStart?: string; plannedEnd?: string; extraPlannedMinutes: number; note: string;
    } }
  | { kind: 'employee'; summary: string; issue?: string; data?: Record<string, unknown> };

const norm = (value?: string) => (value ?? '').trim().toLocaleLowerCase('sr-Latn');
const validDate = (value?: string) => {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};
const containsSensitiveData = (value: string) =>
  /(plata|zarad[aey]|satnica|bankovni račun|broj računa|telefon|e-?mail|jmbg|lična karta|ugovor|lični dokument|zdravstven|medicins)/i.test(value) ||
  /\b[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}\b/.test(value) ||
  /\b\d{13,18}\b/.test(value) ||
  /\b(?:\+381|0)\s?\d{2,3}(?:[\s.-]?\d{3}){1,2}\b/.test(value);
const dateLabel = (value?: string) => validDate(value)
  ? new Intl.DateTimeFormat('sr-Latn', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${value}T00:00:00Z`))
  : value || 'datum nije naveden';

function resolveAction(action: HrAssistantAction, workspace: Workspace): Preview {
  if (action.type === 'employee') {
    const department = workspace.departments.find((item) => norm(item.name) === norm(action.departmentName));
    const position = action.positionName
      ? workspace.positions.find((item) => item.departmentId === department?.id && norm(item.name) === norm(action.positionName))
      : undefined;
    const nicknameExists = action.nickname && workspace.employees.some((employee) => norm(employee.nickname) === norm(action.nickname));
    let issue = '';
    if (workspace.role !== 'owner') issue = 'Nove zaposlene može da unese samo vlasnik.';
    else if (!action.firstName || !action.lastName || !action.nickname || !validDate(action.hiredAt) || !department) issue = 'Nedostaje ime, prezime, jedinstveni nadimak, postojeći sektor ili ispravan datum zaposlenja.';
    else if (nicknameExists) issue = `Nadimak „${action.nickname}“ već postoji.`;
    else if (action.positionName && !position) issue = `Pozicija „${action.positionName}“ nije pronađena u sektoru.`;
    return {
      kind: 'employee',
      summary: `${[action.firstName, action.lastName].filter(Boolean).join(' ') || 'Novi zaposleni'} · nadimak „${action.nickname || '—'}“ · ${department?.name || action.departmentName || 'sektor nije izabran'} · zaposlenje ${dateLabel(action.hiredAt)}`,
      issue: issue || undefined,
      data: department && action.firstName && action.lastName && action.nickname && action.hiredAt ? {
        firstName: action.firstName,
        lastName: action.lastName,
        nickname: action.nickname,
        departmentId: department.id,
        positionId: position?.id ?? '',
        status: 'active',
        hiredAt: action.hiredAt,
        leftAt: '',
        monthlyHours: 221,
        salary: 65000,
        hourlyRate: 0,
        payMode: 'fixed_monthly',
        weeklyHours: 0,
        contractType: 'other',
        annualLeaveDays: null,
        leaveYear: Number(action.hiredAt.slice(0, 4)),
        phone: '',
        email: '',
        bankAccount: '',
        note: '',
      } : undefined,
    };
  }

  const employee = workspace.employees.find((item) => norm(item.nickname) === norm(action.employeeNickname));
  const department = workspace.departments.find((item) => norm(item.name) === norm(action.departmentName));
  const candidates = workspace.shiftTypes.filter((item) => !action.category || item.category === action.category);
  const byCode = action.shiftCode
    ? workspace.shiftTypes.find((item) => norm(item.code) === norm(action.shiftCode) || norm(item.name) === norm(action.shiftCode))
    : undefined;
  const byTimes = candidates.filter((item) =>
    (!action.plannedStart || item.start === action.plannedStart) &&
    (!action.plannedEnd || item.end === action.plannedEnd));
  const shift = byCode ?? (byTimes.length === 1 ? byTimes[0] : !action.shiftCode && !action.plannedStart && !action.plannedEnd && candidates.length === 1 ? candidates[0] : undefined);
  const category = action.category ?? shift?.category;
  let issue = '';
  if (!employee) issue = `Zaposleni sa nadimkom „${action.employeeNickname || '—'}“ nije pronađen.`;
  else if (!validDate(action.date)) issue = 'Datum nije ispravan; navedite tačan datum.';
  else if (!department) issue = `Sektor „${action.departmentName || '—'}“ nije pronađen.`;
  else if (!category) issue = 'Navedite vrstu unosa: smena, slobodan dan, odmor, bolovanje ili drugo odsustvo.';
  else if (!shift) issue = action.shiftCode
    ? `Smena „${action.shiftCode}“ nije pronađena.`
    : 'Navedite šifru/naziv smene ili tačno vreme da bih je povezao sa podešenom smenom.';
  else if (category === 'work' && (!action.plannedStart && !shift.start || !action.plannedEnd && !shift.end)) issue = 'Radna smena mora imati početak i kraj.';
  return {
    kind: 'schedule',
    summary: `${employee ? fullName(employee) : action.employeeNickname || 'Zaposleni nije naveden'} · ${department?.name || action.departmentName || 'sektor nije naveden'} · ${dateLabel(action.date)} · ${shift?.name || action.shiftCode || category || 'smenu treba izabrati'}${category === 'work' ? ` · ${action.plannedStart || shift?.start || '—'}–${action.plannedEnd || shift?.end || '—'}${action.extraPlannedMinutes ? ` + ${action.extraPlannedMinutes} min` : ''}` : ''}`,
    issue: issue || undefined,
    data: employee && department && shift && action.date && category ? {
      employeeId: employee.id,
      date: action.date,
      departmentId: department.id,
      shiftTypeId: shift.id,
      plannedStart: category === 'work' ? (action.plannedStart || shift.start) : undefined,
      plannedEnd: category === 'work' ? (action.plannedEnd || shift.end) : undefined,
      extraPlannedMinutes: category === 'work' ? (action.extraPlannedMinutes ?? 0) : 0,
      note: '',
    } : undefined,
  };
}

export function HrAssistant({ workspace }: { workspace: Workspace }) {
  const [open, setOpen] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const [text, setText] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  const [applied, setApplied] = useState<Record<string, boolean>>({});
  const [multiConfirm, setMultiConfirm] = useState<Record<string, boolean>>({});
  const [actionErrors, setActionErrors] = useState<Record<string, string>>({});
  const planner = usePlanHrAssistant();
  const { saveRecord, saveSchedule } = useHrMutations();
  const busy = planner.isPending || saveRecord.isPending || saveSchedule.isPending;

  const proposals = useMemo(() => turns.map((turn) => (turn.actions ?? []).map((action) => resolveAction(action, workspace))), [turns, workspace]);

  function send(event: FormEvent) {
    event.preventDefault();
    const content = text.trim();
    if (!content || busy || !acknowledged) return;
    const sensitiveRequest = containsSensitiveData(content);
    setText('');
    if (sensitiveRequest) {
      setTurns((current) => [...current,
        { role: 'user', content: '[Poruka zadržana lokalno zbog privatnosti.]' },
        {
          role: 'assistant',
          content: 'Ove podatke zbog privatnosti unesi ručno u odgovarajućem delu aplikacije. AI pomoćnik ne obrađuje plate, bankovne račune, kontakte, ugovore, dokumente ili zdravstvene podatke.',
        },
      ]);
      return;
    }
    const nextMessages: HrAssistantMessage[] = [
      ...turns.map(({ role, content: message }) => ({ role, content: message })),
      { role: 'user' as const, content },
    ].slice(-12);
    setTurns((current) => [...current, { role: 'user', content }]);
    planner.mutate({ data: { messages: nextMessages } }, {
      onSuccess: (plan) => setTurns((current) => [...current, { role: 'assistant', content: plan.reply, actions: plan.actions }]),
      onError: (error) => setTurns((current) => [...current, { role: 'assistant', content: errorMessage(error) }]),
    });
  }

  function apply(key: string, preview: Preview, confirmAdditional = false) {
    if (!preview.data || preview.issue || applied[key]) return;
    setActionErrors((current) => ({ ...current, [key]: '' }));
    if (preview.kind === 'schedule') {
      saveSchedule.mutate({ data: { ...preview.data, confirmMultiAssignment: confirmAdditional } }, {
        onSuccess: () => {
          setApplied((current) => ({ ...current, [key]: true }));
          setMultiConfirm((current) => ({ ...current, [key]: false }));
        },
        onError: (error) => {
          const message = errorMessage(error);
          if (message.toLocaleLowerCase('sr-Latn').includes('potvrdite dodatnu dodelu')) {
            setMultiConfirm((current) => ({ ...current, [key]: true }));
          } else setActionErrors((current) => ({ ...current, [key]: message }));
        },
      });
      return;
    }
    saveRecord.mutate({ kind: 'employees', data: preview.data }, {
      onSuccess: () => setApplied((current) => ({ ...current, [key]: true })),
      onError: (error) => setActionErrors((current) => ({ ...current, [key]: errorMessage(error) })),
    });
  }

  return (
    <>
      {workspace.role !== 'viewer' && (
        <Button
          className="fixed bottom-5 right-5 z-40 h-12 rounded-full px-4 shadow-lg no-print"
          onClick={() => setOpen(true)}
          data-testid="button-open-hr-assistant"
        >
          <Sparkles className="mr-2 h-4 w-4" /> AI pomoćnik
        </Button>
      )}
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="right" className="flex h-[100dvh] w-full flex-col gap-0 p-0 sm:max-w-[460px]" data-testid="panel-hr-assistant">
          <SheetTitle className="sr-only">AI pomoćnik za HR</SheetTitle>
          <div className="flex items-center gap-3 border-b px-5 py-4 pr-14">
            <div className="grid h-10 w-10 place-items-center rounded-xl bg-primary/10 text-primary"><Bot className="h-5 w-5" /></div>
            <div className="min-w-0">
              <h2 className="font-display font-semibold">AI pomoćnik</h2>
              <p className="text-xs text-muted-foreground">Predlozi za raspored i unos zaposlenih</p>
            </div>
            {turns.length > 0 && <Button className="ml-auto" variant="ghost" size="sm" onClick={() => { setTurns([]); setApplied({}); setMultiConfirm({}); setActionErrors({}); }}>Novi razgovor</Button>}
          </div>

          <div className="border-b bg-amber-50/80 px-5 py-3 text-xs leading-relaxed text-amber-950">
            <div className="flex gap-2"><ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" /><p><strong>Privatnost:</strong> poruke se obrađuju preko OpenAI-a. Ne šalji plate, brojeve računa, kontakte, ugovore, dokumenta, zdravstvene podatke ili privatne napomene. Razgovor se ne čuva u HR bazi. Nijedan predlog se ne upisuje bez tvoje potvrde.</p></div>
            <label className="mt-2 flex cursor-pointer items-center gap-2 font-medium">
              <Checkbox checked={acknowledged} onCheckedChange={(value) => setAcknowledged(value === true)} />
              Razumem i želim da nastavim
            </label>
          </div>

          <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4">
            {turns.length === 0 && (
              <div className="rounded-xl border bg-muted/30 p-4 text-sm">
                <p className="font-medium">Mogu da pripremim unos, a ti proveravaš pre čuvanja.</p>
                <ul className="mt-2 space-y-1 text-xs text-muted-foreground">
                  <li>„Upiši nadimak Miljan u Roštilj, 12. novembra, prva smena 08:00–16:30.“</li>
                  <li>„Dodaj slobodan dan za Ninu 15. novembra u sektoru Konobari.“</li>
                  <li>„Dodaj zaposlenog Anu Petrović, nadimak Ana, u Pekaru od 1. decembra.“</li>
                </ul>
              </div>
            )}
            {turns.map((turn, turnIndex) => (
              <div key={`${turn.role}-${turnIndex}`} className={`flex gap-2 ${turn.role === 'user' ? 'flex-row-reverse' : ''}`}>
                <div className={`mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full ${turn.role === 'user' ? 'bg-primary text-primary-foreground' : 'bg-muted text-primary'}`}>
                  {turn.role === 'user' ? <UserRound className="h-3.5 w-3.5" /> : <Sparkles className="h-3.5 w-3.5" />}
                </div>
                <div className={`min-w-0 max-w-[88%] space-y-2 ${turn.role === 'user' ? 'text-right' : ''}`}>
                  <div className={`inline-block rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed ${turn.role === 'user' ? 'bg-primary text-primary-foreground' : 'border bg-card text-card-foreground'}`}>
                    {turn.content}
                  </div>
                  {(turn.actions ?? []).map((action, actionIndex) => {
                    const key = `${turnIndex}-${actionIndex}`;
                    const preview = proposals[turnIndex]?.[actionIndex];
                    if (!preview) return null;
                    return (
                      <div key={key} className="rounded-xl border bg-card p-3 text-left shadow-sm">
                        <div className="mb-2 flex items-center gap-2 text-xs font-semibold">
                          {action.type === 'schedule' ? <CalendarDays className="h-4 w-4 text-primary" /> : <UserRound className="h-4 w-4 text-primary" />}
                          {action.type === 'schedule' ? 'Predlog rasporeda' : 'Novi zaposleni'}
                        </div>
                        <p className="text-xs leading-relaxed">{preview.summary}</p>
                        {preview.issue && <p className="mt-2 flex items-start gap-1.5 text-xs text-destructive"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />{preview.issue}</p>}
                        {multiConfirm[key] && <p className="mt-2 flex items-start gap-1.5 rounded-md bg-amber-50 p-2 text-xs text-amber-900"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />Zaposleni već ima unos tog dana. Potvrdi da zaista treba dodati još jednu smenu. Vremensko preklapanje će i dalje biti odbijeno.</p>}
                        {actionErrors[key] && <p className="mt-2 text-xs text-destructive">{actionErrors[key]}</p>}
                        {applied[key] ? (
                          <div className="mt-3 flex items-center gap-1.5 text-xs font-medium text-emerald-700"><Check className="h-4 w-4" />Sačuvano u aplikaciji</div>
                        ) : (
                          <Button
                            size="sm"
                            className="mt-3 w-full"
                            disabled={busy || Boolean(preview.issue)}
                            onClick={() => apply(key, preview, multiConfirm[key] === true)}
                          >
                            {busy ? <LoaderCircle className="mr-2 h-4 w-4 animate-spin" /> : null}
                            {multiConfirm[key] ? 'Potvrdi dodatnu smenu' : preview.kind === 'schedule' ? 'Sačuvaj u raspored' : 'Dodaj zaposlenog'}
                          </Button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
            {planner.isPending && <div className="flex items-center gap-2 text-xs text-muted-foreground"><LoaderCircle className="h-4 w-4 animate-spin" />Pripremam predlog…</div>}
          </div>

          <form onSubmit={send} className="space-y-2 border-t bg-background p-4">
            <Textarea
              value={text}
              onChange={(event) => setText(event.target.value)}
              placeholder={acknowledged ? 'Opiši šta želiš da uneseš…' : 'Prvo potvrdi da razumeš obaveštenje o privatnosti'}
              disabled={!acknowledged || busy}
              maxLength={2000}
              className="min-h-[88px] resize-none"
              data-testid="input-hr-assistant"
            />
            <div className="flex items-center justify-between gap-3">
              <span className="text-[11px] text-muted-foreground">Do 2.000 karaktera · predlog prvo proveravaš</span>
              <Button type="submit" disabled={!acknowledged || !text.trim() || busy} data-testid="button-send-hr-assistant">
                <Send className="mr-2 h-4 w-4" />Pošalji
              </Button>
            </div>
          </form>
        </SheetContent>
      </Sheet>
    </>
  );
}
