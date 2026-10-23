import { useMemo, useState } from 'react';
import { Search, RefreshCw, Info, CheckCircle2, AlertTriangle, BookOpen } from 'lucide-react';
import type { SheetInput, SheetPreview, ActionResult } from '@workspace/api-client-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useWs } from '@/components/app-shell';
import { PageHeader, Panel, Field, ReadOnlyNote } from '@/components/common';
import { useSheetMutations } from '@/hooks/use-hr';
import { can, currentMonth, errorMessage, fmtDateTime, fullName, str } from '@/lib/hr';

type Cfg = Record<string, unknown>;
function asMap(v: unknown): Record<string, string> {
  if (!v || typeof v !== 'object') return {};
  return Object.fromEntries(Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, String(x)]));
}

export default function SheetsPage() {
  const ws = useWs();
  const cfg = (ws.sheets ?? {}) as Cfg;
  const editable = can.edit(ws.role);
  const { inspect, sync } = useSheetMutations();
  const [sheetId, setSheetId] = useState(str(cfg.spreadsheetId));
  const [tab, setTab] = useState(str(cfg.tab));
  const [month, setMonth] = useState(str(cfg.month) || currentMonth());
  const [headerRow, setHeaderRow] = useState(String(cfg.headerRow ?? 1));
  const [nickCol, setNickCol] = useState(String(cfg.nicknameColumn ?? 1));
  const [dayCol, setDayCol] = useState(String(cfg.firstDayColumn ?? 2));
  const [mappings, setMappings] = useState<Record<string, string>>(asMap(cfg.mappings));
  const [codeMappings, setCodeMappings] = useState<Record<string, string>>(asMap(cfg.codeMappings));
  const [meta, setMeta] = useState<SheetPreview | null>(null);
  const [preview, setPreview] = useState<SheetPreview | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [result, setResult] = useState<ActionResult | null>(null);

  const input = (withTab: boolean): SheetInput => ({
    spreadsheetId: sheetId.trim(), ...(withTab && tab ? { tab } : {}), month,
    headerRow: Number(headerRow) || 1, nicknameColumn: Number(nickCol) || 1, firstDayColumn: Number(dayCol) || 2, mappings, codeMappings,
  });

  const loadTabs = () => {
    setErr(null);
    inspect.mutate({ data: input(false) }, { onSuccess: (r) => { setMeta(r); if (!tab && r.tabs[0]) setTab(r.tabs[0]); }, onError: (e) => setErr(errorMessage(e)) });
  };
  const loadPreview = () => {
    setErr(null);
    inspect.mutate({ data: input(true) }, { onSuccess: (r) => { setPreview(r); if (!meta) setMeta(r); }, onError: (e) => setErr(errorMessage(e)) });
  };
  const runSync = () => {
    setErr(null); setResult(null);
    sync.mutate({ data: input(true) }, { onSuccess: (r) => setResult(r), onError: (e) => setErr(errorMessage(e)) });
  };

  const sourceCodes = useMemo(() => {
    if (!preview) return [] as string[];
    const hr = Number(headerRow) || 1; const dc = (Number(dayCol) || 2) - 1;
    const set = new Set<string>();
    preview.values.slice(hr).forEach((row) => row.slice(dc).forEach((c) => { const v = c.trim(); if (v) set.add(v); }));
    return Array.from(set).slice(0, 40);
  }, [preview, headerRow, dayCol]);
  const unknown = preview?.unknownNicknames ?? [];
  const mappedNames = Object.keys(mappings);
  const nameKeys = Array.from(new Set([...unknown, ...mappedNames]));
  const issues = Array.isArray(cfg.issues) ? (cfg.issues as unknown[]).map(String) : [];

  return (
    <div>
      <PageHeader eyebrow="Integracija" title="Google Sheets" subtitle="Uvoz rasporeda iz postojeće tabele. Samo čitanje: izvorna tabela se nikada ne menja, a uvoz popunjava isključivo prazna polja u rasporedu." />
      {!editable && <ReadOnlyNote />}
      <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
        <div className="space-y-4">
          <Panel title="1. Izvor">
            <div className="grid gap-3 sm:grid-cols-[1fr_auto] items-end">
              <Field label="Link ili ID tabele"><Input value={sheetId} onChange={(e) => setSheetId(e.target.value)} placeholder="https://docs.google.com/spreadsheets/d/…" data-testid="input-sheet-id" /></Field>
              <Button variant="outline" onClick={loadTabs} disabled={!sheetId.trim() || inspect.isPending} data-testid="button-load-tabs"><Search className="h-4 w-4 mr-1.5" />Učitaj listove</Button>
            </div>
            {meta && <p className="mt-2 text-xs text-muted-foreground">Tabela: <span className="font-medium text-foreground">{meta.title}</span> · {meta.tabs.length} listova</p>}
            <div className="mt-3 grid gap-3 sm:grid-cols-5">
              <Field label="List" className="sm:col-span-2">
                {meta?.tabs.length ? (
                  <Select value={tab} onValueChange={setTab}><SelectTrigger data-testid="select-sheet-tab"><SelectValue placeholder="Izaberite" /></SelectTrigger><SelectContent>{meta.tabs.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent></Select>
                ) : <Input value={tab} onChange={(e) => setTab(e.target.value)} placeholder="Naziv lista" data-testid="input-sheet-tab" />}
              </Field>
              <Field label="Mesec"><Input type="month" value={month} onChange={(e) => setMonth(e.target.value)} data-testid="input-sheet-month" /></Field>
              <Field label="Red zaglavlja"><Input type="number" min={1} value={headerRow} onChange={(e) => setHeaderRow(e.target.value)} data-testid="input-header-row" /></Field>
              <div className="grid grid-cols-2 gap-2">
                <Field label="Kol. ime"><Input type="number" min={1} value={nickCol} onChange={(e) => setNickCol(e.target.value)} data-testid="input-nickname-column" /></Field>
                <Field label="Kol. 1. dan"><Input type="number" min={1} value={dayCol} onChange={(e) => setDayCol(e.target.value)} data-testid="input-first-day-column" /></Field>
              </div>
            </div>
            <Button className="mt-3" variant="outline" onClick={loadPreview} disabled={!sheetId.trim() || !tab || inspect.isPending} data-testid="button-preview"><BookOpen className="h-4 w-4 mr-1.5" />{inspect.isPending ? 'Učitavanje…' : 'Pregled lista'}</Button>
            {err && <div className="mt-3 rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive" data-testid="text-sheet-error">{err}</div>}
          </Panel>

          {preview && (
            <Panel title="2. Pregled (ograničen)" bodyClass="p-0">
              <div className="overflow-auto max-h-80">
                <table className="text-[11px] tnum border-separate border-spacing-0">
                  <tbody>{preview.values.map((row, r) => (
                    <tr key={r} className={r + 1 === Number(headerRow) ? 'bg-accent font-semibold' : ''}>
                      <td className="sticky left-0 bg-muted px-2 py-1 border-b border-r text-muted-foreground">{r + 1}</td>
                      {row.map((c, ci) => <td key={ci} className={`px-2 py-1 border-b whitespace-nowrap ${ci + 1 === Number(nickCol) ? 'bg-primary/5 font-medium' : ''} ${ci + 1 >= Number(dayCol) && r + 1 > Number(headerRow) ? 'text-primary' : ''}`}>{c}</td>)}
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            </Panel>
          )}

          {(preview || nameKeys.length > 0) && (
            <Panel title="3. Uparivanje">
              <div className="grid gap-4 md:grid-cols-2">
                <div>
                  <div className="text-xs font-semibold mb-2">Imena iz tabele <span className="text-muted-foreground font-normal">({unknown.length} nepoznatih)</span></div>
                  {nameKeys.length === 0 ? <p className="text-xs text-muted-foreground">Sva imena su prepoznata po nadimku.</p> : (
                    <ul className="space-y-1.5">{nameKeys.map((n) => (
                      <li key={n} className="grid grid-cols-[1fr_1.4fr] gap-2 items-center text-xs">
                        <span className="truncate font-medium">{n}</span>
                        <Select value={mappings[n] ?? 'skip'} onValueChange={(v) => setMappings((m) => { const x = { ...m }; if (v === 'skip') delete x[n]; else x[n] = v; return x; })}>
                          <SelectTrigger className="h-8" data-testid={`select-map-name-${n}`}><SelectValue /></SelectTrigger>
                          <SelectContent><SelectItem value="skip">Preskoči</SelectItem>{ws.employees.map((e) => <SelectItem key={e.id} value={e.id}>{fullName(e)} ({e.nickname})</SelectItem>)}</SelectContent>
                        </Select>
                      </li>
                    ))}</ul>
                  )}
                </div>
                <div>
                  <div className="text-xs font-semibold mb-2">Šifre smena</div>
                  {sourceCodes.length === 0 && Object.keys(codeMappings).length === 0 ? <p className="text-xs text-muted-foreground">Učitajte pregled da biste videli šifre.</p> : (
                    <ul className="space-y-1.5">{Array.from(new Set([...sourceCodes, ...Object.keys(codeMappings)])).map((c) => {
                      const auto = ws.shiftTypes.find((s) => s.code.toLowerCase() === c.toLowerCase());
                      return (
                        <li key={c} className="grid grid-cols-[1fr_1.4fr] gap-2 items-center text-xs">
                          <span className="tnum font-medium">{c}</span>
                          <Select value={codeMappings[c] ?? (auto ? 'auto' : 'skip')} onValueChange={(v) => setCodeMappings((m) => { const x = { ...m }; if (v === 'skip' || v === 'auto') delete x[c]; else x[c] = v; return x; })}>
                            <SelectTrigger className="h-8" data-testid={`select-map-code-${c}`}><SelectValue /></SelectTrigger>
                            <SelectContent>{auto && <SelectItem value="auto">Automatski: {auto.name}</SelectItem>}<SelectItem value="skip">Preskoči</SelectItem>{ws.shiftTypes.map((s) => <SelectItem key={s.id} value={s.id}>{s.code} · {s.name}</SelectItem>)}</SelectContent>
                          </Select>
                        </li>
                      );
                    })}</ul>
                  )}
                </div>
              </div>
            </Panel>
          )}
        </div>

        <div className="space-y-4">
          <Panel title="Status sinhronizacije">
            <dl className="space-y-2 text-xs">
              <div className="flex justify-between"><dt className="text-muted-foreground">Status</dt><dd className="font-medium" data-testid="text-sheet-status">{str(cfg.status) || 'Nije povezano'}</dd></div>
              <div className="flex justify-between"><dt className="text-muted-foreground">Poslednja sinhronizacija</dt><dd className="tnum">{cfg.lastSync ? fmtDateTime(str(cfg.lastSync)) : '—'}</dd></div>
              <div className="flex justify-between"><dt className="text-muted-foreground">List</dt><dd>{str(cfg.tab) || '—'}</dd></div>
            </dl>
            {editable && <Button className="mt-4 w-full" onClick={runSync} disabled={!sheetId.trim() || !tab || sync.isPending} data-testid="button-sync"><RefreshCw className={`h-4 w-4 mr-1.5 ${sync.isPending ? 'animate-spin' : ''}`} />{sync.isPending ? 'Uvoz u toku…' : 'Uvezi u prazna polja'}</Button>}
            {result && (
              <div className="mt-3 rounded-md border bg-accent/50 px-3 py-2 text-xs" data-testid="text-sync-result">
                <div className="flex items-center gap-1.5 font-semibold"><CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />{result.message}</div>
                {result.count !== undefined && <div className="tnum">Uvezeno polja: {result.count}</div>}
              </div>
            )}
          </Panel>
          {((result?.issues?.length ?? 0) > 0 || issues.length > 0) && (
            <Panel title={<span className="inline-flex items-center gap-1.5"><AlertTriangle className="h-3.5 w-3.5 text-amber-600" />Problemi pri uvozu</span>} bodyClass="p-0">
              <ul className="divide-y max-h-80 overflow-y-auto text-xs">{(result?.issues ?? issues).map((i, k) => <li key={k} className="px-4 py-1.5">{i}</li>)}</ul>
            </Panel>
          )}
          <div className="rounded-xl border bg-card p-4 text-xs text-muted-foreground space-y-2">
            <div className="flex items-center gap-1.5 font-semibold text-foreground"><Info className="h-3.5 w-3.5 text-primary" />Kako radi uvoz</div>
            <p>Podržano je samo čitanje. Dvosmerna sinhronizacija ne postoji.</p>
            <p>Nepoznata imena i šifre se preskaču. Polja koja već imaju unos se ne menjaju i prijavljuju se kao konflikt.</p>
            <p>Tabela mora biti deljena tako da je server može pročitati. Podešavanje se čuva posle uvoza.</p>
          </div>
        </div>
      </div>
    </div>
  );
}
