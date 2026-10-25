import { useEffect, useState, type FormEvent } from 'react';
import type { Settings } from '@workspace/api-client-react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Field } from '@/components/common';
import { useHrMutations } from '@/hooks/use-hr';
import { useToast } from '@/hooks/use-toast';
import { errorMessage, weekdayShort } from '@/lib/hr';
import { cn } from '@/lib/utils';

export function RulesForm({ settings, disabled, submitLabel = 'Sačuvaj pravila', overrides, onSaved }: { settings: Settings; disabled?: boolean; submitLabel?: string; overrides?: Partial<Settings>; onSaved?: () => void }) {
  const { saveSettings } = useHrMutations();
  const { toast } = useToast();
  const [s, setS] = useState<Settings>(settings);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { setS(settings); }, [settings]);
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setS((p) => ({ ...p, [k]: v }));
  const toggleDay = (d: number) => set('workDays', s.workDays.includes(d) ? s.workDays.filter((x) => x !== d) : [...s.workDays, d].sort());
  const toggleAlertDay = (d: number) => set('contractAlertDays', s.contractAlertDays.includes(d) ? s.contractAlertDays.filter(x => x !== d) : [...s.contractAlertDays, d].sort((a, b) => b - a));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!s.restaurantName.trim()) return setErr('Naziv restorana je obavezan.');
    setErr(null);
    saveSettings.mutate({ data: { ...s, restaurantName: s.restaurantName.trim(), ...overrides } }, {
      onSuccess: () => { toast({ title: 'Podešavanja sačuvana' }); onSaved?.(); },
      onError: (x) => setErr(errorMessage(x)),
    });
  };

  return (
    <form onSubmit={submit} className="space-y-4" data-testid="form-settings">
      <fieldset disabled={disabled} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-[1fr_140px]">
          <Field label="Naziv restorana"><Input value={s.restaurantName} onChange={(e) => set('restaurantName', e.target.value)} data-testid="input-restaurant-name" /></Field>
          <Field label="Valuta"><Input value={s.currency} onChange={(e) => set('currency', e.target.value.toUpperCase())} maxLength={4} data-testid="input-currency" /></Field>
        </div>
        <Field label={`Cena obroka po radnom danu (${s.currency})`} hint="Iznos se množi sa brojem radnih dana zaposlenog i prikazuje se posebno u izveštaju plata. Dodaje se gotovini, odvojeno od zarade.">
          <Input type="number" min={0} step="0.01" value={s.mealRate} onChange={(e) => set('mealRate', Number(e.target.value))} data-testid="input-meal-rate" />
        </Field>
        <div className="rounded-lg border bg-muted/40 px-3 py-2 text-[11px] text-muted-foreground">Procenti su interna podešavanja procene zarade, a ne zvanični obračun. Referentni noćni minimum primenjuje se samo ako ga uključite.</div>
        <div className="grid gap-3 sm:grid-cols-4">
          <Field label="Interni noćni period od"><Input type="time" value={s.nightStart} onChange={(e) => set('nightStart', e.target.value)} data-testid="input-night-start" /></Field>
          <Field label="Interni noćni period do"><Input type="time" value={s.nightEnd} onChange={(e) => set('nightEnd', e.target.value)} data-testid="input-night-end" /></Field>
          <Field label="Referentni noćni period od"><Input type="time" value={s.legalNightStart} onChange={(e) => set('legalNightStart', e.target.value)} data-testid="input-legal-night-start" /></Field>
          <Field label="Referentni noćni period do"><Input type="time" value={s.legalNightEnd} onChange={(e) => set('legalNightEnd', e.target.value)} data-testid="input-legal-night-end" /></Field>
          <Field label="Dodatak za noćni rad %"><Input type="number" min={0} step="0.01" value={s.nightPremiumPercent} onChange={(e) => set('nightPremiumPercent', Number(e.target.value))} data-testid="input-night-premium" /></Field>
          <Field label="Referentni minimum noćnog dodatka %"><Input type="number" min={0} step="0.01" value={s.legalNightPremiumFloorPercent} onChange={(e) => set('legalNightPremiumFloorPercent', Number(e.target.value))} data-testid="input-legal-night-floor" /></Field>
          <Field label="Dodatak za prekovremeni rad %"><Input type="number" min={0} step="0.01" value={s.overtimePremiumPercent} onChange={(e) => set('overtimePremiumPercent', Number(e.target.value))} data-testid="input-overtime-premium" /></Field>
        </div>
        <label className="flex items-center gap-2 rounded-md border px-3 py-2 text-xs">
          <input type="checkbox" checked={s.applyLegalPremiumFloor} onChange={(e) => set('applyLegalPremiumFloor', e.target.checked)} className="accent-primary" />
          Primeni referentni minimum kao dodatak noćnom radu
        </label>
        <div className="rounded-md border px-3 py-2 text-xs">{s.applyLegalPremiumFloor ? 'Uključen je referentni minimum za noćne sate koji ne ulaze u interni noćni period.' : 'Referentni minimum je isključen; noćni sati se obračunavaju po unetom dodatku.'} Ugovore u kojima je noćni dodatak već uračunat označite u kartonu zaposlenog.</div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Osnova za prekovremeni rad"><div className="rounded-md border bg-muted/40 px-3 py-2 text-sm">Dnevni prag, bez mesečnog proseka</div></Field>
          <Field label="Dnevni prag za prekovremeni rad (h)"><Input type="number" min={0} step="0.5" value={s.dailyOvertimeHours} onChange={(e) => set('dailyOvertimeHours', Number(e.target.value))} data-testid="input-daily-overtime" /></Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Slobodni dani u mesečnoj kvoti">
            <Input type="number" min={0} max={31} step={1} value={s.monthlyOffDayQuota ?? 4}
              onChange={(e) => set('monthlyOffDayQuota', Number(e.target.value))} data-testid="input-monthly-off-day-quota" />
          </Field>
          <Field label="Postupanje sa danima preko kvote">
            <Select value={s.extraOffDayPolicy ?? 'review'} onValueChange={(v) => set('extraOffDayPolicy', v as Settings['extraOffDayPolicy'])}>
              <SelectTrigger data-testid="select-extra-off-day-policy"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="review">Ručna odluka vlasnika</SelectItem>
                <SelectItem value="unpaid">Označi kao neplaćene</SelectItem>
                <SelectItem value="reduce_next_month">Umanji kvotu sledećeg meseca</SelectItem>
              </SelectContent>
            </Select>
          </Field>
        </div>
        <p className="text-[11px] text-muted-foreground">
          {s.extraOffDayPolicy === 'unpaid'
            ? 'Višak se vidi u rasporedu i proceni. Novčani odbitak se ne izmišlja — vlasnik ga unosi kao proverenu korekciju zarade.'
            : s.extraOffDayPolicy === 'reduce_next_month'
              ? 'Za svaki evidentirani dan preko kvote, sledeći mesec se kvota tog zaposlenog smanjuje za jedan dan (najmanje do nule).'
              : 'Prekoračenje se prikazuje i označava za proveru; plata i naredni mesec se ne menjaju automatski.'}
        </p>
        <Field label="Radni dani">
          <div className="flex flex-wrap gap-1.5">
            {[1, 2, 3, 4, 5, 6, 0].map((d) => (
              <button type="button" key={d} onClick={() => toggleDay(d)} className={cn('h-8 w-12 rounded-md border text-xs font-medium transition-colors', s.workDays.includes(d) ? 'bg-primary text-primary-foreground border-primary' : 'bg-card hover:bg-muted')} data-testid={`button-workday-${d}`}>{weekdayShort[d]}</button>
            ))}
          </div>
        </Field>
        <Field label="Upozorenja za istek ugovora (dana unapred)">
          <div className="flex flex-wrap gap-2">
            {[60, 30, 15, 7, 0].map(d => <label key={d} className="inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs">
              <input type="checkbox" checked={s.contractAlertDays.includes(d)} onChange={() => toggleAlertDay(d)} className="accent-primary" />
              {d === 0 ? 'Na dan isteka' : `${d} dana`}
            </label>)}
          </div>
          <p className="mt-1 text-[11px] text-muted-foreground">Istekli ugovori se prikazuju u svakom slučaju. Upozorenje se može privremeno potvrditi na kontrolnoj tabli.</p>
        </Field>
      </fieldset>
      {err && <div className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">{err}</div>}
      {!disabled && <Button type="submit" disabled={saveSettings.isPending} data-testid="button-save-settings">{saveSettings.isPending ? 'Čuvanje…' : submitLabel}</Button>}
    </form>
  );
}
