import { useState, type FormEvent } from 'react';
import { useLocation } from 'wouter';
import { Check } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useWs } from '@/components/app-shell';
import { PageHeader, Panel, Dot, EmptyBlock } from '@/components/common';
import { RulesForm } from '@/components/rules-form';
import { DemoControls } from '@/pages/settings';
import { useHrMutations } from '@/hooks/use-hr';
import { can } from '@/lib/hr';

const COLORS = ['#1f56d6', '#0e8fb8', '#14866d', '#c27c0e', '#9d3b8f'];

export default function SetupPage() {
  const ws = useWs();
  const [, nav] = useLocation();
  const { saveRecord, saveSettings } = useHrMutations();
  const [name, setName] = useState('');
  if (!can.settings(ws.role)) return <EmptyBlock title="Početno podešavanje radi vlasnik" text="Obratite se vlasniku restorana." />;
  const addDept = (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    saveRecord.mutate({ kind: 'departments', data: { name: name.trim(), color: COLORS[ws.departments.length % COLORS.length] } }, { onSuccess: () => setName('') });
  };
  return (
    <div className="max-w-3xl">
      <PageHeader eyebrow="Početak" title="Početno podešavanje" subtitle="Tri kratka koraka. Ostatak aplikacije je dostupan i pre završetka." />
      <div className="space-y-4">
        <Panel title="1. Restoran i pravila obračuna"><RulesForm settings={ws.settings} /></Panel>
        <Panel title="2. Sektori">
          <form onSubmit={addDept} className="flex gap-2"><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="npr. Kuhinja" data-testid="input-setup-department" /><Button type="submit" variant="outline" disabled={saveRecord.isPending} data-testid="button-setup-add-department">Dodaj</Button></form>
          <div className="mt-3 flex flex-wrap gap-2">{ws.departments.map((d) => <span key={d.id} className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs"><Dot color={d.color} />{d.name}</span>)}
            {ws.departments.length === 0 && <span className="text-xs text-muted-foreground">Još nema sektora.</span>}</div>
        </Panel>
        <Panel title="3. Demo podaci (opciono)"><DemoControls /></Panel>
        <div className="flex justify-end">
          <Button disabled={saveSettings.isPending || !ws.settings.restaurantName.trim()} onClick={() => saveSettings.mutate({ data: { ...ws.settings, setupComplete: true } }, { onSuccess: () => nav('/dashboard') })} data-testid="button-finish-setup">Završi podešavanje</Button>
        </div>
      </div>
      <p className="mt-2 text-[11px] text-muted-foreground inline-flex items-center gap-1"><Check className="h-3 w-3" />Prvo sačuvajte korak 1 (naziv je obavezan). Završetak označava podešavanje kao završeno.</p>
    </div>
  );
}
