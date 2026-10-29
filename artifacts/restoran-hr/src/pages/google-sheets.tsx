import { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, CloudDownload, ExternalLink, RefreshCw, Sheet, ShieldCheck, Trash2 } from 'lucide-react';
import { getHrSheetsMetadata, importHrSheetsSchedule, previewHrSheetsImport, useDeleteHrSheetsImport, useDeleteHrSheetsLegacyImport, useGetHrSheetsLegacyImport, type SheetsImportResult, type SheetsMetadata, type SheetsPreview } from '@workspace/api-client-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ConfirmButton, PageHeader, Panel, EmptyBlock } from '@/components/common';
import { SearchableSelect } from '@/components/searchable-select';
import { useWs } from '@/components/app-shell';
import { useHrMutations, useInvalidateAll } from '@/hooks/use-hr';
import { errorMessage, fmtDateTime, fullName } from '@/lib/hr';

const DEFAULT_SHEET_URL = 'https://docs.google.com/spreadsheets/d/1h685G1e1mQBzqDwaiXq8M1A2f_ATOS_IObYdumqNyKQ/edit';

export default function GoogleSheetsPage() {
  const ws = useWs();
  const config = ws.sheetSyncConfigs[0];
  const [localConfig, setLocalConfig] = useState(config);
  const activeConfig = localConfig ?? config;
  const { saveRecord } = useHrMutations();
  const invalidate = useInvalidateAll();
  const [url, setUrl] = useState(activeConfig?.spreadsheetUrl ?? DEFAULT_SHEET_URL);
  const [metadata, setMetadata] = useState<SheetsMetadata | null>(null);
  const [tabTitle, setTabTitle] = useState(activeConfig?.tabTitle ?? '');
  const [preview, setPreview] = useState<SheetsPreview | null>(null);
  const [mappings, setMappings] = useState<Record<string, string>>(activeConfig?.nicknameMappings ?? {});
  const [confirmConflicts, setConfirmConflicts] = useState(false);
  const [busy, setBusy] = useState<'connect' | 'preview' | 'import' | ''>('');
  const [error, setError] = useState('');
  const [result, setResult] = useState<SheetsImportResult | null>(null);
  const [deleteNotice, setDeleteNotice] = useState('');
  const [deletingBatchId, setDeletingBatchId] = useState('');
  const deleteImport = useDeleteHrSheetsImport();
  const { data: legacyImport, refetch: refreshLegacyImport } = useGetHrSheetsLegacyImport({
    query: { enabled: ws.role === 'owner', refetchOnWindowFocus: true },
  });
  const deleteLegacyImport = useDeleteHrSheetsLegacyImport();
  const importBatches = activeConfig?.scheduleImportBatches ?? [];
  const employees = useMemo(() => ws.employees.filter(employee => employee.status === 'active')
    .sort((a, b) => fullName(a).localeCompare(fullName(b), 'sr')), [ws.employees]);
  const hasMappableRows = preview?.unknownNames.some(unknown => Boolean(mappings[String(unknown.rawName ?? '')])) ?? false;

  if (ws.role !== 'owner') return <div><PageHeader eyebrow="Integracija" title="Google Sheets" /><EmptyBlock title="Pristup je dostupan samo vlasniku" text="Pregled i uvoz rasporeda mogu da menjaju raspored zaposlenih." /></div>;

  const saveConfig = async (nextMetadata: SheetsMetadata, selectedTab: string, nextMappings = mappings, syncResult?: { message: string }) => {
    const data: Record<string, unknown> = {
      id: activeConfig?.id ?? 'google-sheet-main', spreadsheetUrl: url.trim(),
      spreadsheetId: nextMetadata.spreadsheetId, spreadsheetTitle: nextMetadata.spreadsheetTitle,
      tabTitle: selectedTab, nicknameMappings: nextMappings,
      lastSyncAt: syncResult ? new Date().toISOString() : activeConfig?.lastSyncAt ?? '',
      lastSyncStatus: syncResult ? 'synced' : 'connected',
      lastSyncSummary: syncResult?.message ?? activeConfig?.lastSyncSummary ?? '',
      scheduleImportBatches: activeConfig?.scheduleImportBatches ?? [],
    };
    if (activeConfig?.version) data.version = activeConfig.version;
    await saveRecord.mutateAsync({ kind: 'sheetSyncConfigs', data });
    setLocalConfig({ ...activeConfig, ...data, version: (activeConfig?.version ?? 0) + 1 } as NonNullable<typeof activeConfig>);
  };
  const connect = async () => {
    setBusy('connect'); setError(''); setResult(null);
    try {
      const found = await getHrSheetsMetadata({ spreadsheetUrl: url.trim() });
      const nextTab = found.tabs.some(t => t.title === tabTitle) ? tabTitle : found.tabs[0]?.title ?? '';
      setMetadata(found); setTabTitle(nextTab); setPreview(null);
      if (nextTab) await saveConfig(found, nextTab);
    } catch (e) { setError(errorMessage(e)); }
    finally { setBusy(''); }
  };
  const loadPreview = async () => {
    if (!metadata || !tabTitle) return;
    setBusy('preview'); setError(''); setResult(null); setConfirmConflicts(false);
    try {
      const data = await previewHrSheetsImport({ spreadsheetUrl: url.trim(), tabTitle });
      setPreview(data);
      setMappings(activeConfig?.nicknameMappings ?? {});
      await saveConfig(metadata, tabTitle, activeConfig?.nicknameMappings ?? {});
    } catch (e) { setError(errorMessage(e)); }
    finally { setBusy(''); }
  };
  const importSchedule = async () => {
    if (!preview || (preview.conflicts.length > 0 && !confirmConflicts)) return;
    setBusy('import'); setError(''); setResult(null); setDeleteNotice('');
    try {
      const imported = await importHrSheetsSchedule({
        spreadsheetUrl: url.trim(), tabTitle, nicknameMappings: mappings, confirmConflicts,
      });
      setResult(imported);
      setPreview(null);
      const previewDates = preview.entries.map(entry => String(entry.date)).sort();
      setLocalConfig(previous => previous ? {
        ...previous, tabTitle, nicknameMappings: mappings, lastSyncAt: imported.lastSyncAt,
        lastSyncStatus: 'synced', lastSyncSummary: imported.message,
        scheduleImportBatches: imported.importBatchId
          ? [...(previous.scheduleImportBatches ?? []), {
              id: imported.importBatchId, importedAt: imported.lastSyncAt,
              spreadsheetTitle: metadata?.spreadsheetTitle ?? '', tabTitle,
              importedCount: imported.imported,
              firstDate: previewDates[0] ?? imported.lastSyncAt.slice(0, 10),
              lastDate: previewDates.at(-1) ?? imported.lastSyncAt.slice(0, 10),
            }]
          : previous.scheduleImportBatches,
        version: previous.version + 1,
      } : config ? {
        ...config, tabTitle, nicknameMappings: mappings, lastSyncAt: imported.lastSyncAt,
        lastSyncStatus: 'synced', lastSyncSummary: imported.message,
        scheduleImportBatches: config.scheduleImportBatches ?? [],
      } : previous);
      await invalidate();
    } catch (e) { setError(errorMessage(e)); }
    finally { setBusy(''); }
  };
  const removeImport = (batchId: string) => {
    setDeletingBatchId(batchId); setError(''); setDeleteNotice('');
    deleteImport.mutate({ batchId }, {
      onSuccess: async response => {
        setResult(current => current?.importBatchId === batchId ? null : current);
        setLocalConfig(previous => previous ? {
          ...previous,
          scheduleImportBatches: (previous.scheduleImportBatches ?? []).filter(batch => batch.id !== batchId),
          version: previous.version + 1,
        } : previous);
        setDeleteNotice(response.message);
        await invalidate();
        setDeletingBatchId('');
      },
      onError: e => {
        setError(errorMessage(e));
        setDeletingBatchId('');
      },
    });
  };
  const removeLegacyImport = () => {
    setError(''); setDeleteNotice('');
    deleteLegacyImport.mutate(undefined, {
      onSuccess: async response => {
        setDeleteNotice(response.message);
        await Promise.all([invalidate(), refreshLegacyImport()]);
      },
      onError: e => setError(errorMessage(e)),
    });
  };
  const removeButton = (batchId: string, tab: string, count: number) => (
    <ConfirmButton
      title="Poništiti ovaj uvoz rasporeda?"
      description={`Iz rasporeda aplikacije biće uklonjene stavke iz uvoza „${tab}“ (${count}). Ručno izmenjene stavke, već sačuvani obračuni i izvorni Google Sheet ostaju nepromenjeni.`}
      confirmLabel={deletingBatchId === batchId ? 'Brisanje…' : 'Poništi uvoz'}
      onConfirm={() => removeImport(batchId)}
      trigger={open => (
        <Button type="button" size="sm" variant="outline" className="text-destructive hover:text-destructive"
          disabled={deleteImport.isPending} onClick={open} data-testid={`button-delete-import-${batchId}`}>
          <Trash2 className="mr-1.5 h-3.5 w-3.5" />Poništi uvoz
        </Button>
      )}
    />
  );

  return <div className="space-y-4">
    <PageHeader eyebrow="Uvoz rasporeda" title="Google Sheets" subtitle="Raspored se čita iz tabele; aplikacija nikada ne menja izvorni Google Sheet." />
    <div className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-xs text-blue-950">
      <div className="flex items-start gap-2"><ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" /><div><strong>Jednosmerno čitanje.</strong> Pre uvoza prikazujemo pronađene zaposlene, nepoznata imena i moguće dvostruke dodele. Postojeće smene se ne prepisuju. Povezani Google nalog mora imati pristup tabeli.</div></div>
    </div>
    <Panel title="Izvor rasporeda">
      <div className="grid gap-3 md:grid-cols-[1fr_auto]">
        <div className="flex min-w-0 gap-2">
          <Input value={url} onChange={e => setUrl(e.target.value)} placeholder="https://docs.google.com/spreadsheets/d/…" data-testid="input-google-sheet-url" />
          <Button onClick={() => void connect()} disabled={busy !== '' || !url.trim()} data-testid="button-connect-google-sheet"><Sheet className="mr-1.5 h-4 w-4" />{busy === 'connect' ? 'Povezivanje…' : 'Učitaj tabove'}</Button>
        </div>
        {metadata && <Select value={tabTitle} onValueChange={setTabTitle}><SelectTrigger className="md:w-64" data-testid="select-google-sheet-tab"><SelectValue placeholder="Izaberite mesec" /></SelectTrigger><SelectContent>{metadata.tabs.map(tab => <SelectItem key={tab.sheetId} value={tab.title}>{tab.title}</SelectItem>)}</SelectContent></Select>}
      </div>
      {metadata && <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <Badge variant="secondary">{metadata.spreadsheetTitle}</Badge>
        <span>{metadata.tabs.length} tabova pronađeno</span>
        <a href={url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary"><ExternalLink className="h-3 w-3" />Otvori izvor</a>
        <Button variant="outline" size="sm" className="ml-auto" onClick={() => void loadPreview()} disabled={busy !== '' || !tabTitle} data-testid="button-preview-google-sheet"><RefreshCw className="mr-1 h-3.5 w-3.5" />{busy === 'preview' ? 'Čitanje…' : 'Pregledaj raspored'}</Button>
      </div>}
      {activeConfig?.spreadsheetId && <div className="mt-3 flex flex-wrap items-center gap-2 border-t pt-3 text-xs text-muted-foreground">
        <Badge variant="secondary">{activeConfig.lastSyncAt ? 'Poslednji uvoz uspešno završen' : 'Tabela povezana'}</Badge>
        {activeConfig.lastSyncAt && <span>{fmtDateTime(activeConfig.lastSyncAt)} · {activeConfig.lastSyncSummary}</span>}
      </div>}
    </Panel>

    {error && <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">{error}</div>}
    {deleteNotice && <div role="status" className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-950">{deleteNotice}</div>}
    {result && <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-950">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 font-semibold"><CheckCircle2 className="h-4 w-4" />Uvoz je završen</div>
        {result.importBatchId && removeButton(result.importBatchId, tabTitle, result.imported)}
      </div>
      <p className="mt-1 text-xs">{result.message}</p>
      {result.unknownNames.length > 0 && <p className="mt-1 text-xs">Nepoznata imena: {result.unknownNames.join(', ')}</p>}
      {result.conflicts.length > 0 && <ul className="mt-2 list-disc pl-5 text-xs">{result.conflicts.slice(0, 8).map((c, i) => <li key={i}>{c}</li>)}</ul>}
    </div>}
    {(legacyImport?.count ?? 0) > 0 && <Panel title="Stari uvezeni raspored">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-medium">{legacyImport?.count} označenih stavki iz ranijih uvoza</p>
          <p className="text-xs text-muted-foreground">
            {legacyImport?.firstDate} – {legacyImport?.lastDate}. Obuhvataju se samo rasporedne stavke sa sačuvanom oznakom Google Sheets uvoza.
          </p>
        </div>
        <ConfirmButton
          title="Obrisati stare uvezene smene?"
          description={`Iz rasporeda će biti uklonjeno ${legacyImport?.count} starijih stavki (${legacyImport?.firstDate} – ${legacyImport?.lastDate}) koje nose oznaku uvoza iz Google Sheets. Ručno unete smene i sačuvani obračuni ostaju nepromenjeni.`}
          confirmLabel={deleteLegacyImport.isPending ? 'Brisanje…' : 'Obriši stare uvoze'}
          onConfirm={removeLegacyImport}
          trigger={open => (
            <Button type="button" size="sm" variant="outline" className="text-destructive hover:text-destructive"
              disabled={deleteLegacyImport.isPending} onClick={open} data-testid="button-delete-legacy-import">
              <Trash2 className="mr-1.5 h-3.5 w-3.5" />Obriši stare uvoze
            </Button>
          )}
        />
      </div>
    </Panel>}
    {importBatches.filter(batch => batch.id !== result?.importBatchId).length > 0 && <Panel title="Ranije uvezeni rasporedi">
      <div className="space-y-2">
        {importBatches.filter(batch => batch.id !== result?.importBatchId).slice().reverse().map(batch => (
          <div key={batch.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border px-3 py-2.5">
            <div className="min-w-0">
              <div className="text-sm font-medium">{batch.spreadsheetTitle} · {batch.tabTitle}</div>
              <div className="text-xs text-muted-foreground">
                {batch.firstDate} – {batch.lastDate} · {batch.importedCount} stavki · {fmtDateTime(batch.importedAt)}
              </div>
            </div>
            {removeButton(batch.id, batch.tabTitle, batch.importedCount)}
          </div>
        ))}
      </div>
    </Panel>}

    {preview && <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <div className="rounded-lg border bg-card p-3"><div className="text-xs text-muted-foreground">Prepoznate dodele</div><div className="mt-1 text-xl font-semibold">{preview.totalEntries}</div></div>
        <div className="rounded-lg border bg-card p-3"><div className="text-xs text-muted-foreground">Nepoznata imena</div><div className="mt-1 text-xl font-semibold">{preview.unknownNames.length}</div></div>
        <div className="rounded-lg border bg-card p-3"><div className="text-xs text-muted-foreground">Potrebna potvrda</div><div className="mt-1 text-xl font-semibold">{preview.conflicts.length}</div></div>
        <div className="rounded-lg border bg-card p-3"><div className="text-xs text-muted-foreground">Napomene</div><div className="mt-1 text-xl font-semibold">{preview.issues.length}</div></div>
      </div>
      {preview.unknownNames.length > 0 && <Panel title="Mapiraj nepoznata imena">
        <p className="mb-3 text-xs text-muted-foreground">Izaberite profil za imena koja se ne poklapaju sa nadimkom zaposlenog. Neuparena imena će biti preskočena.</p>
        <div className="grid gap-2 md:grid-cols-2">{preview.unknownNames.map((unknown, i) => {
          const rawName = String(unknown.rawName ?? '');
          return <div key={`${rawName}-${i}`} className="flex items-center gap-2 rounded-md border px-3 py-2">
            <span className="min-w-0 flex-1 truncate text-sm font-medium">{rawName}</span>
            <SearchableSelect
              value={mappings[rawName] ?? 'unmatched'}
              onValueChange={id => setMappings(m => id === 'unmatched' ? Object.fromEntries(Object.entries(m).filter(([k]) => k !== rawName)) : { ...m, [rawName]: id })}
              className="w-48"
              placeholder="Izaberi zaposlenog"
              searchPlaceholder="Pretraži ime ili nadimak…"
              testId={`select-sheet-map-${i}`}
              options={[
                { value: 'unmatched', label: 'Preskoči' },
                ...employees.map(e => ({
                  value: e.id,
                  label: `${fullName(e)} · ${e.nickname}${e.status === 'inactive' ? ' · neaktivan' : ''}`,
                  searchText: `${fullName(e)} ${e.nickname} ${e.status === 'inactive' ? 'neaktivan arhiviran' : 'aktivan'}`,
                })),
              ]}
            />
          </div>;
        })}</div>
      </Panel>}
      {preview.conflicts.length > 0 && <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950">
        <div className="flex items-center gap-2 font-semibold"><AlertTriangle className="h-4 w-4" />Potrebna je ručna provera</div>
        <ul className="mt-2 max-h-48 space-y-1 overflow-y-auto">{preview.conflicts.slice(0, 30).map((conflict, i) => <li key={i}>{String(conflict.employeeName)} · {String(conflict.date)} — {String(conflict.reason)}{Array.isArray(conflict.assignments) ? ` (${conflict.assignments.join('; ')})` : ''}</li>)}</ul>
        <label className="mt-3 flex items-start gap-2 border-t border-amber-200 pt-3">
          <input type="checkbox" checked={confirmConflicts} onChange={e => setConfirmConflicts(e.target.checked)} className="mt-0.5 accent-amber-700" />
          <span>Potvrđujem da zaposleni zaista radi na više mesta tog dana. Postojeće slobodne dane, odsustva i unose koji se ne poklapaju aplikacija neće prepisati.</span>
        </label>
      </div>}
      {preview.issues.length > 0 && <Panel title="Ćelije koje traže proveru"><ul className="space-y-1 text-xs text-muted-foreground">{preview.issues.slice(0, 30).map((issue, i) => <li key={i}>• {issue}</li>)}</ul></Panel>}
      <Panel title={`Pregled dodela · ${preview.tabTitle}`} bodyClass="p-0">
        {preview.entries.length === 0 ? <div className="p-4"><EmptyBlock title="Nema prepoznatih dodela" text="Proverite mapiranje zaposlenih, sektor i zaglavlja smena." /></div> :
          <div className="max-h-[460px] overflow-auto"><table className="w-full min-w-[760px] text-xs">
            <thead className="sticky top-0 bg-muted text-left"><tr><th className="px-3 py-2">Datum</th><th className="px-3 py-2">Zaposleni</th><th className="px-3 py-2">Sektor</th><th className="px-3 py-2">Smena</th><th className="px-3 py-2">Vreme</th><th className="px-3 py-2">Vrsta</th></tr></thead>
            <tbody className="divide-y">{preview.entries.slice(0, 300).map((entry, i) => <tr key={`${String(entry.employeeId)}-${String(entry.date)}-${i}`}>
              <td className="px-3 py-2">{String(entry.date)}</td><td className="px-3 py-2 font-medium">{String(entry.employeeName)}</td><td className="px-3 py-2">{String(entry.departmentName)}</td><td className="px-3 py-2"><span className="font-semibold">{String(entry.shiftCode ?? entry.shiftLabel)}</span>{String(entry.shiftName ?? '') !== '' && <span className="ml-1 text-muted-foreground">{String(entry.shiftName)}</span>}</td><td className="px-3 py-2">{String(entry.plannedStart)}–{String(entry.plannedEnd)}</td><td className="px-3 py-2">{String(entry.category)}</td>
            </tr>)}</tbody>
          </table>{preview.entries.length > 300 && <p className="px-3 py-2 text-xs text-muted-foreground">Prikazano je prvih 300 od {preview.entries.length} dodela.</p>}</div>}
      </Panel>
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={() => void importSchedule()} disabled={busy !== '' || (preview.totalEntries === 0 && !hasMappableRows) || (preview.conflicts.length > 0 && !confirmConflicts)} data-testid="button-import-google-sheet"><CloudDownload className="mr-1.5 h-4 w-4" />{busy === 'import' ? 'Uvoz…' : 'Uvezi u raspored'}</Button>
        <span className="text-xs text-muted-foreground">Nepoznata imena i ćelije sa greškama neće biti uvezene. Izvorna tabela ostaje neizmenjena.</span>
      </div>
    </div>}
  </div>;
}
