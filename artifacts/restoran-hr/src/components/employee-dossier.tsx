import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Archive, Download, FileText, Plus, Upload } from 'lucide-react';
import type { Employee } from '@workspace/api-client-react';
import { downloadHrDocument, requestHrDocumentUpload } from '@workspace/api-client-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { Field, Panel } from '@/components/common';
import { useWs } from '@/components/app-shell';
import { useHrMutations } from '@/hooks/use-hr';
import { useToast } from '@/hooks/use-toast';
import { can, convertPayAmount, errorMessage, fmtDate, fmtMoney, fullName, type PayMode } from '@/lib/hr';

const contractTypeLabel: Record<string, string> = {
  indefinite: 'Na neodređeno', fixed_term: 'Na određeno', temporary: 'Privremeni i povremeni poslovi',
  student: 'Studentska zadruga', other: 'Drugo',
};
const categoryLabel: Record<string, string> = {
  contract: 'Ugovor', amendment: 'Aneks', identity: 'Lična dokumentacija',
  registration: 'Prijava / odjava', sanitary: 'Sanitarna knjižica',
  certificate: 'Uverenje / potvrda', vacation_decision: 'Rešenje o godišnjem odmoru',
  medical: 'Lekarsko uverenje', training: 'Obuka', other: 'Druga dokumentacija',
};
const statusLabel: Record<string, string> = { draft: 'Nacrt', active: 'Aktivan', ended: 'Završen', archived: 'Arhiviran' };
const acceptedTypes = new Set([
  'application/pdf', 'image/jpeg', 'image/png', 'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
]);
const mimeByExt: Record<string, string> = {
  pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};
function contractDurationMonths(start: string, end: string) {
  if (!start || !end) return '';
  const a = new Date(`${start}T12:00:00`), b = new Date(`${end}T12:00:00`);
  let months = (b.getFullYear() - a.getFullYear()) * 12 + b.getMonth() - a.getMonth();
  if (b.getDate() < a.getDate()) months--;
  return Math.max(0, months);
}

function expiryLabel(date: string) {
  if (!date) return { text: 'Bez roka', tone: 'secondary' as const };
  const days = Math.ceil((new Date(`${date}T12:00:00`).getTime() - new Date().setHours(12, 0, 0, 0)) / 86400000);
  if (days < 0) return { text: `Istekao pre ${Math.abs(days)} d`, tone: 'destructive' as const };
  if (days === 0) return { text: 'Ističe danas', tone: 'destructive' as const };
  if (days <= 30) return { text: `Ističe za ${days} d`, tone: 'destructive' as const };
  return { text: `Važi do ${fmtDate(date)}`, tone: 'secondary' as const };
}

function ContractDialog({ open, onOpenChange, employee, contract }: {
  open: boolean; onOpenChange: (open: boolean) => void; employee: Employee; contract?: any;
}) {
  const ws = useWs();
  const { saveRecord } = useHrMutations();
  const { toast } = useToast();
  const [type, setType] = useState(contract?.type ?? 'indefinite');
  const [customTypeName, setCustomTypeName] = useState(contract?.customTypeName ?? '');
  const [status, setStatus] = useState(contract?.status ?? 'active');
  const [startDate, setStart] = useState(contract?.startDate ?? new Date().toISOString().slice(0, 10));
  const [endDate, setEnd] = useState(contract?.endDate ?? '');
  const [contractNumber, setNumber] = useState(contract?.contractNumber ?? '');
  const [documentId, setDocument] = useState(contract?.documentId ?? '');
  const [payMode, setPayMode] = useState(contract?.payMode ?? 'fixed_monthly');
  const [agreedAmount, setAmount] = useState(String(contract?.agreedAmount ?? 0));
  const [weeklyHours, setWeeklyHours] = useState(String(contract?.weeklyHours ?? employee.weeklyHours ?? 0));
  const [cooperativeName, setCooperativeName] = useState(contract?.cooperativeName ?? '');
  const [cooperativeContact, setCooperativeContact] = useState(contract?.cooperativeContact ?? '');
  const [cooperativeNumber, setCooperativeNumber] = useState(contract?.cooperativeNumber ?? '');
  const [nightPremiumIncludedInBase, setNightPremiumIncludedInBase] = useState(Boolean(contract?.nightPremiumIncludedInBase));
  const [note, setNote] = useState(contract?.note ?? '');
  const [error, setError] = useState('');
  const documents = ws.documents.filter(d => d.employeeId === employee.id && !d.archived);
  useEffect(() => {
    if (!open) return;
    setType(contract?.type ?? 'indefinite');
    setCustomTypeName(contract?.customTypeName ?? '');
    setStatus(contract?.status ?? 'active');
    setStart(contract?.startDate ?? new Date().toISOString().slice(0, 10));
    setEnd(contract?.endDate ?? '');
    setNumber(contract?.contractNumber ?? '');
    setDocument(contract?.documentId ?? '');
    setPayMode(contract?.payMode ?? 'fixed_monthly');
    setAmount(String(contract?.agreedAmount ?? 0));
    setWeeklyHours(String(contract?.weeklyHours ?? employee.weeklyHours ?? 0));
    setCooperativeName(contract?.cooperativeName ?? '');
    setCooperativeContact(contract?.cooperativeContact ?? '');
    setCooperativeNumber(contract?.cooperativeNumber ?? '');
    setNightPremiumIncludedInBase(Boolean(contract?.nightPremiumIncludedInBase));
    setNote(contract?.note ?? '');
    setError('');
  }, [open, contract, employee.weeklyHours]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setError('');
    const data: Record<string, unknown> = {
      employeeId: employee.id, type, customTypeName: customTypeName.trim(), status, startDate, endDate,
      contractDurationMonths: contractDurationMonths(startDate, endDate) || 0, contractNumber: contractNumber.trim(),
      documentId, payMode, agreedAmount: Number(agreedAmount), weeklyHours: Number(weeklyHours),
      cooperativeName: cooperativeName.trim(), cooperativeContact: cooperativeContact.trim(),
      cooperativeNumber: cooperativeNumber.trim(), nightPremiumIncludedInBase, note: note.trim(),
    };
    if (contract) { data.id = contract.id; data.version = contract.version; }
    saveRecord.mutate({ kind: 'contracts', data }, {
      onSuccess: () => { toast({ title: contract ? 'Ugovor ažuriran' : 'Ugovor dodat u istoriju' }); onOpenChange(false); },
      onError: e => setError(errorMessage(e)),
    });
  };

  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="max-h-[92dvh] max-w-2xl overflow-y-auto">
      <DialogHeader><DialogTitle>{contract ? 'Izmena ugovora' : 'Novi ugovor / aneks'}</DialogTitle></DialogHeader>
      <form onSubmit={submit} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Vrsta ugovora"><Select value={type} onValueChange={setType}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{Object.entries(contractTypeLabel).map(([key, label]) => <SelectItem key={key} value={key}>{label}</SelectItem>)}</SelectContent></Select></Field>
          {type === 'other' && <Field label="Naziv druge vrste ugovora"><Input value={customTypeName} onChange={e => setCustomTypeName(e.target.value)} required maxLength={240} /></Field>}
          <Field label="Status"><Select value={status} onValueChange={setStatus}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{Object.entries(statusLabel).map(([key, label]) => <SelectItem key={key} value={key}>{label}</SelectItem>)}</SelectContent></Select></Field>
          <Field label="Početak važenja"><Input type="date" required value={startDate} onChange={e => setStart(e.target.value)} /></Field>
          <Field label="Kraj važenja"><Input type="date" value={endDate} onChange={e => setEnd(e.target.value)} /></Field>
          <Field label="Trajanje (punih meseci)"><div className="rounded-md border bg-muted/40 px-3 py-2 text-sm">{contractDurationMonths(startDate, endDate) || (endDate ? '0' : 'Nema datuma završetka')}</div></Field>
          <Field label="Broj ugovora / aneksa"><Input value={contractNumber} onChange={e => setNumber(e.target.value)} maxLength={120} /></Field>
          <Field label="Povezani dokument"><Select value={documentId || 'none'} onValueChange={v => setDocument(v === 'none' ? '' : v)}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="none">Nije povezan</SelectItem>{documents.map(d => <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>)}</SelectContent></Select></Field>
          <Field label="Način obračuna zarade"><Select value={payMode} onValueChange={value => {
            const next = value as PayMode;
            setAmount(previous => convertPayAmount(previous, payMode as PayMode, next));
            setPayMode(next);
          }}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="fixed_monthly">Mesečna plata</SelectItem><SelectItem value="hourly">Samo satnica</SelectItem></SelectContent></Select></Field>
          <Field label={payMode === 'fixed_monthly' ? `Ugovorena mesečna plata (${ws.settings.currency})` : `Ugovorena satnica (${ws.settings.currency}/h)`}
            hint={`${payMode === 'fixed_monthly' ? 'Satnica za dodatke = mesečna plata ÷ 221 h (26 × 8,5 h).' : 'Unosi se direktan iznos po satu.'} Promena modela automatski preračuna iznos po osnovi od 221 h; proverite pre čuvanja.`}>
            <Input type="number" min={0} step="0.01" value={agreedAmount} onChange={e => setAmount(e.target.value)} />
          </Field>
          <Field label="Ugovoreni nedeljni fond (h)"><Input type="number" min={0} max={168} step="0.5" value={weeklyHours} onChange={e => setWeeklyHours(e.target.value)} /></Field>
          {type === 'student' && <>
            <Field label="Naziv studentske zadruge"><Input value={cooperativeName} onChange={e => setCooperativeName(e.target.value)} maxLength={240} /></Field>
            <Field label="Kontakt zadruge"><Input value={cooperativeContact} onChange={e => setCooperativeContact(e.target.value)} maxLength={240} /></Field>
            <Field label="Broj članske evidencije"><Input value={cooperativeNumber} onChange={e => setCooperativeNumber(e.target.value)} maxLength={120} /></Field>
          </>}
        </div>
        <label className="flex items-start gap-2 rounded-md border px-3 py-2 text-xs">
          <input type="checkbox" checked={nightPremiumIncludedInBase} onChange={e => setNightPremiumIncludedInBase(e.target.checked)} className="mt-0.5 accent-primary" />
          <span>Noćni rad je već vrednovan u osnovnoj zaradi po ovom ugovoru — ne dodavati ga ponovo u procenu.</span>
        </label>
        <Field label="Interna napomena"><Textarea value={note} onChange={e => setNote(e.target.value)} rows={3} maxLength={20000} /></Field>
        {error && <p className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">{error}</p>}
        <DialogFooter><Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Otkaži</Button><Button type="submit" disabled={saveRecord.isPending}>Sačuvaj</Button></DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}

function DocumentUploadDialog({ open, onOpenChange, employee }: { open: boolean; onOpenChange: (open: boolean) => void; employee: Employee }) {
  const { saveRecord } = useHrMutations();
  const { toast } = useToast();
  const [file, setFile] = useState<File | null>(null);
  const [category, setCategory] = useState('other');
  const [expiresAt, setExpiresAt] = useState('');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError('');
    if (!file) return setError('Izaberite dokument.');
    const extension = file.name.split('.').pop()?.toLowerCase() ?? '';
    const contentType = file.type || mimeByExt[extension] || '';
    if (!acceptedTypes.has(contentType) || !mimeByExt[extension]) return setError('Dozvoljeni formati su PDF, JPG, PNG, DOC i DOCX.');
    if (file.size < 1 || file.size > 25 * 1024 * 1024) return setError('Dokument mora biti manji od 25 MB.');
    setBusy(true);
    try {
      const target = await requestHrDocumentUpload({ name: file.name, size: file.size, contentType });
      const uploaded = await fetch(target.uploadURL, { method: 'PUT', headers: { 'Content-Type': contentType }, body: file });
      if (!uploaded.ok) throw new Error(`Učitavanje datoteke nije uspelo (${uploaded.status}).`);
      await saveRecord.mutateAsync({ kind: 'documents', data: {
        employeeId: employee.id, name: file.name, category, mimeType: contentType,
        sizeBytes: file.size, uploadedAt: new Date().toISOString(), expiresAt, notes: notes.trim(),
        archived: false, objectPath: target.objectPath,
      } });
      toast({ title: 'Dokument je bezbedno sačuvan' });
      onOpenChange(false); setFile(null); setExpiresAt(''); setNotes('');
    } catch (e) { setError(errorMessage(e)); }
    finally { setBusy(false); }
  };

  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="max-w-lg">
      <DialogHeader><DialogTitle>Dodaj dokument zaposlenog</DialogTitle></DialogHeader>
      <form onSubmit={submit} className="space-y-3">
        <Field label="Datoteka"><Input type="file" accept=".pdf,.jpg,.jpeg,.png,.doc,.docx" onChange={e => setFile(e.target.files?.[0] ?? null)} /></Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Kategorija"><Select value={category} onValueChange={setCategory}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{Object.entries(categoryLabel).map(([key, label]) => <SelectItem key={key} value={key}>{label}</SelectItem>)}</SelectContent></Select></Field>
          <Field label="Važi do (opciono)"><Input type="date" value={expiresAt} onChange={e => setExpiresAt(e.target.value)} /></Field>
        </div>
        <Field label="Napomena"><Textarea rows={2} value={notes} onChange={e => setNotes(e.target.value)} maxLength={20000} /></Field>
        <p className="text-[11px] text-muted-foreground">Datoteka se čuva privatno i može je preuzeti samo ovlašćeni vlasnik ili menadžer. Maksimalna veličina je 25 MB.</p>
        {error && <p className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">{error}</p>}
        <DialogFooter><Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Otkaži</Button><Button type="submit" disabled={busy}>{busy ? 'Učitavanje…' : 'Sačuvaj dokument'}</Button></DialogFooter>
      </form>
    </DialogContent>
  </Dialog>;
}

export function EmployeeDossier({ employee }: { employee: Employee }) {
  const ws = useWs();
  const { saveRecord } = useHrMutations();
  const { toast } = useToast();
  const [contractOpen, setContractOpen] = useState(false);
  const [documentOpen, setDocumentOpen] = useState(false);
  const [editingContract, setEditingContract] = useState<any>(null);
  const owner = can.money(ws.role);
  const manager = can.edit(ws.role);
  const contracts = useMemo(() => ws.contracts.filter(c => c.employeeId === employee.id).sort((a, b) => b.startDate.localeCompare(a.startDate)), [ws.contracts, employee.id]);
  const documents = useMemo(() => ws.documents.filter(d => d.employeeId === employee.id).sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt)), [ws.documents, employee.id]);

  const download = async (id: string, name: string) => {
    try {
      const blob = await downloadHrDocument(id);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url; anchor.download = name; anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
    } catch (e) { toast({ title: 'Preuzimanje nije uspelo', description: errorMessage(e), variant: 'destructive' }); }
  };
  const archive = (doc: any) => saveRecord.mutate({ kind: 'documents', data: { ...doc, archived: true } }, {
    onSuccess: () => toast({ title: 'Dokument arhiviran' }),
  });

  return <>
    {owner && <Panel title="Istorija ugovora" actions={<Button size="sm" onClick={() => { setEditingContract(null); setContractOpen(true); }}><Plus className="mr-1 h-4 w-4" />Ugovor / aneks</Button>}>
      {contracts.length === 0 ? <p className="text-xs text-muted-foreground">Ugovori još nisu uneti.</p> : <div className="space-y-2">
        {contracts.map(c => <div key={c.id} className="flex flex-col gap-2 rounded-lg border p-3 sm:flex-row sm:items-center">
          <div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2 text-sm font-medium">{contractTypeLabel[c.type] ?? c.type}<Badge variant={c.status === 'active' ? 'default' : 'secondary'}>{statusLabel[c.status] ?? c.status}</Badge></div>
            <div className="mt-1 text-xs text-muted-foreground">{fmtDate(c.startDate)} – {c.endDate ? fmtDate(c.endDate) : 'bez roka'}{c.contractNumber ? ` · br. ${c.contractNumber}` : ''}</div>
            <div className="text-xs text-muted-foreground">{c.payMode === 'hourly' ? 'Satnica' : 'Mesečna plata'}: {fmtMoney(c.agreedAmount, ws.settings.currency)}{c.payMode === 'hourly' ? '/h' : '/mes'} · {c.weeklyHours} h nedeljno</div>
            {c.note && <div className="mt-1 text-xs">{c.note}</div>}
          </div>
          <Button variant="outline" size="sm" onClick={() => { setEditingContract(c); setContractOpen(true); }}>Izmeni</Button>
        </div>)}
      </div>}
    </Panel>}
    {manager && <Panel title="Dokumentacija" actions={<Button size="sm" onClick={() => setDocumentOpen(true)}><Upload className="mr-1 h-4 w-4" />Dodaj dokument</Button>}>
      {documents.length === 0 ? <p className="text-xs text-muted-foreground">Dokumentacija još nije uneta.</p> : <ul className="divide-y">
        {documents.map(d => {
          const expiry = expiryLabel(d.expiresAt);
          return <li key={d.id} className={`flex flex-col gap-2 py-3 sm:flex-row sm:items-center ${d.archived ? 'opacity-60' : ''}`}>
            <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary"><FileText className="h-4 w-4" /></div>
            <div className="min-w-0 flex-1"><div className="truncate text-sm font-medium">{d.name}</div>
              <div className="text-[11px] text-muted-foreground">{categoryLabel[d.category] ?? d.category} · {fmtDate(d.uploadedAt)} · {(d.sizeBytes / 1024 / 1024).toFixed(2)} MB</div>
              {d.notes && <div className="truncate text-xs text-muted-foreground">{d.notes}</div>}
            </div>
            <Badge variant={d.archived ? 'secondary' : expiry.tone}>{d.archived ? 'Arhiviran' : expiry.text}</Badge>
            {!d.archived && <Button size="icon" variant="ghost" title="Preuzmi dokument" onClick={() => void download(d.id, d.name)}><Download className="h-4 w-4" /></Button>}
            {manager && !d.archived && <Button size="icon" variant="ghost" title="Arhiviraj dokument" onClick={() => archive(d)} disabled={saveRecord.isPending}><Archive className="h-4 w-4" /></Button>}
          </li>;
        })}
      </ul>}
      <p className="mt-2 text-[11px] text-muted-foreground">Arhivirani dokumenti ostaju u istoriji, ali se ne mogu preuzeti. Nova verzija se dodaje kao novi dokument.</p>
    </Panel>}
    {owner && <ContractDialog open={contractOpen} onOpenChange={setContractOpen} employee={employee} contract={editingContract} />}
    {manager && <DocumentUploadDialog open={documentOpen} onOpenChange={setDocumentOpen} employee={employee} />}
  </>;
}
