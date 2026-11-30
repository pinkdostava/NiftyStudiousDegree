import type { ReactNode } from 'react';
import type { Employee } from '@workspace/api-client-react';
import { useWs } from '@/components/app-shell';
import {
  can, currentMonth, employeeContractExpiry, fullName, fmtDate, fmtDateTime, fmtMoney,
  leaveStatusLabel, leaveTypeLabel, sanitaryRenewalDate, dayCount,
} from '@/lib/hr';

const statusLabels: Record<string, string> = { active: 'Aktivan', inactive: 'Arhiviran', former: 'Bivši zaposleni' };
const contractTypeLabels: Record<string, string> = {
  indefinite: 'Na neodređeno', fixed_term: 'Na određeno', temporary: 'Privremeni i povremeni poslovi',
  student: 'Studentska zadruga', other: 'Drugo',
};
const contractStatusLabels: Record<string, string> = { draft: 'Nacrt', active: 'Aktivan', ended: 'Završen', archived: 'Arhiviran' };
const documentCategoryLabels: Record<string, string> = {
  contract: 'Ugovor', amendment: 'Aneks', identity: 'Lična dokumentacija', registration: 'Prijava / odjava',
  sanitary: 'Sanitarna knjižica', certificate: 'Uverenje / potvrda', vacation_decision: 'Rešenje o godišnjem odmoru',
  medical: 'Lekarsko uverenje', training: 'Obuka', other: 'Druga dokumentacija',
};
const adjustmentLabels: Record<string, string> = { bonus: 'Nagrada', fine: 'Kazna', shortage: 'Manjak', executor: 'Izvršitelj', recka: 'Recka', other: 'Ostalo' };
const offDayLabels: Record<string, string> = {
  pending: 'Nije rešeno', carry_unused: 'Prenos neiskorišćenih', pay_unused: 'Isplata neiskorišćenih',
  deduct_excess: 'Odbitak viška', reduce_next_month: 'Manja kvota sledećeg meseca',
};

function text(value: unknown) {
  if (value === null || value === undefined || value === '') return 'Nije uneto';
  if (typeof value === 'boolean') return value ? 'Da' : 'Ne';
  return String(value);
}

function PrintSection({ title, children }: { title: string; children: ReactNode }) {
  return <section className="employee-print-history">
    <h3>{title}</h3>
    {children}
  </section>;
}

function PrintRows({ items, empty }: { items: { title: string; lines: string[] }[]; empty: string }) {
  if (!items.length) return <p className="employee-print-muted">{empty}</p>;
  return <ul>{items.map((item, index) => <li key={`${item.title}-${index}`}>
    <b>{item.title}</b>{item.lines.filter(Boolean).map((line, lineIndex) => <span key={lineIndex}>{line}</span>)}
  </li>)}</ul>;
}

export function EmployeePrintCard({ employee, includeHistory = false }: { employee: Employee; includeHistory?: boolean }) {
  const ws = useWs();
  const period = currentMonth();
  const department = ws.departments.find(item => item.id === employee.departmentId);
  const position = ws.positions.find(item => item.id === employee.positionId);
  const salaryHistory = ws.salaryChanges.filter(item => item.employeeId === employee.id)
    .sort((a, b) => b.effectiveMonth.localeCompare(a.effectiveMonth));
  const latestSalary = salaryHistory.find(item => item.effectiveMonth <= period);
  const activeContract = ws.contracts.filter(item => item.employeeId === employee.id && item.status !== 'archived' && item.status !== 'draft' &&
    item.startDate.slice(0, 7) <= period && (!item.endDate || item.endDate.slice(0, 7) >= period))
    .sort((a, b) => b.startDate.localeCompare(a.startDate))[0];
  const payMode = latestSalary?.payMode ?? activeContract?.payMode ?? employee.payMode ??
    (Number(employee.salary ?? 0) > 0 ? 'fixed_monthly' : 'hourly');
  const currentPay = latestSalary?.amount ?? activeContract?.agreedAmount ??
    (payMode === 'fixed_monthly' ? employee.salary : Number(employee.hourlyRate ?? 0) || Number(position?.hourlyRate ?? 0));
  const transportHistory = ws.transportChanges.filter(item => item.employeeId === employee.id)
    .sort((a, b) => b.effectiveMonth.localeCompare(a.effectiveMonth));
  const currentTransport = transportHistory.find(item => item.effectiveMonth <= period);
  const contracts = ws.contracts.filter(item => item.employeeId === employee.id).sort((a, b) => b.startDate.localeCompare(a.startDate));
  const documents = ws.documents.filter(item => item.employeeId === employee.id).sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt));
  const leaves = ws.leaves.filter(item => item.employeeId === employee.id).sort((a, b) => b.startDate.localeCompare(a.startDate));
  const adjustments = ws.adjustments.filter(item => item.employeeId === employee.id).sort((a, b) => b.month.localeCompare(a.month));
  const loans = ws.employeeLoans.filter(item => item.employeeId === employee.id).sort((a, b) => b.startMonth.localeCompare(a.startMonth));
  const payments = ws.payrollPayments.filter(item => item.employeeId === employee.id).sort((a, b) => b.month.localeCompare(a.month));
  const offDays = ws.offDayResolutions.filter(item => item.employeeId === employee.id).sort((a, b) => b.month.localeCompare(a.month));
  const audit = ws.audit.filter(item => item.entityId === employee.id).slice(0, 100);
  const money = can.money(ws.role);

  const profileFields: [string, unknown][] = [
    ['Ime i prezime', fullName(employee)],
    ['Nadimak', employee.nickname],
    ['Status', statusLabels[employee.status] ?? employee.status],
    ['Sektor', department?.name],
    ['Pozicija', position?.name || 'Bez pozicije'],
    ['Telefon', employee.phone],
    ['E-pošta', employee.email],
    ['Adresa', employee.address],
    ['Broj računa u banci', employee.bankAccount],
    ['Datum zaposlenja', employee.hiredAt ? fmtDate(employee.hiredAt) : ''],
    ['Datum poslednjeg radnog dana', employee.leftAt ? fmtDate(employee.leftAt) : ''],
    ['Vrsta ugovora', contractTypeLabels[employee.contractType ?? 'other'] ?? employee.contractType ?? ''],
    ['Trajanje ugovora na određeno', employee.contractType === 'fixed_term' ? `${employee.contractDurationMonths ?? 0} meseci` : 'Nije na određeno'],
    ['Osnova za obnovu ugovora', employee.contractRenewalAnchorDate ? fmtDate(employee.contractRenewalAnchorDate) : 'Datum zaposlenja'],
    ['Očekivani istek ugovora', employee.contractType === 'fixed_term' ? fmtDate(employeeContractExpiry(employee)) : 'Nije na određeno'],
    ['Datum sanitarnog pregleda', employee.sanitaryExamDate ? fmtDate(employee.sanitaryExamDate) : ''],
    ['Sledeći sanitarni rok', employee.sanitaryExamDate ? fmtDate(sanitaryRenewalDate(employee.sanitaryExamDate)) : ''],
    ['Mesečni fond sati', `${employee.monthlyHours ?? 0} h`],
    ['Nedeljni fond sati', `${employee.weeklyHours ?? 0} h`],
    ['Režim zarade', payMode === 'fixed_monthly' ? 'Mesečna plata' : 'Satnica'],
    ['Početna plata/satnica iz profila', payMode === 'fixed_monthly'
      ? fmtMoney(employee.salary ?? 0, ws.settings.currency)
      : `${fmtMoney(employee.hourlyRate ?? position?.hourlyRate ?? 0, ws.settings.currency)}/h`],
    ['Trenutna zarada', `${fmtMoney(currentPay, ws.settings.currency)}${payMode === 'fixed_monthly' ? '/mes' : '/h'} · ${period}`],
    ['Cena pojedinačne noćne vožnje', fmtMoney(currentTransport?.amount ?? 0, ws.settings.currency)],
    ['Godišnji odmor', employee.annualLeaveDays == null ? 'Nije podešeno' : `${employee.annualLeaveDays} dana · ${employee.leaveYear ?? ''}`],
    ['Pravo na obrok', employee.mealEligible ? 'Da' : 'Ne'],
    ['Slava', employee.slavaName ? `${employee.slavaName} · ${employee.slavaMonthDay ? `${employee.slavaMonthDay.slice(3, 5)}.${employee.slavaMonthDay.slice(0, 2)}.` : 'datum nije unet'}` : 'Nije uneto'],
    ['Interna napomena', employee.note],
  ];

  return <article className="employee-print-card">
    <header>
      <h2>{fullName(employee)}{employee.demo ? ' · DEMO' : ''}</h2>
      <p>{department?.name ?? 'Bez sektora'} · {position?.name ?? 'Bez pozicije'} · {statusLabels[employee.status] ?? employee.status}</p>
    </header>
    <dl className="employee-print-fields">
      {profileFields.map(([label, value]) => <div key={label}>
        <dt>{label}</dt><dd>{text(value)}</dd>
      </div>)}
    </dl>

    {includeHistory && money && <>
      <PrintSection title="Istorija ugovora">
        <PrintRows empty="Nema unetih ugovora." items={contracts.map(item => ({
          title: `${contractTypeLabels[item.type] ?? item.type} · ${contractStatusLabels[item.status] ?? item.status}`,
          lines: [
            `${fmtDate(item.startDate)} – ${item.endDate ? fmtDate(item.endDate) : 'bez roka'}${item.contractNumber ? ` · broj ${item.contractNumber}` : ''}`,
            `${item.payMode === 'hourly' ? 'Satnica' : 'Mesečna plata'}: ${fmtMoney(item.agreedAmount, ws.settings.currency)} · ${item.weeklyHours} h nedeljno`,
            item.cooperativeName ? `Zadruga: ${item.cooperativeName} · kontakt ${item.cooperativeContact || 'nije unet'} · evidencija ${item.cooperativeNumber || 'nije uneta'}` : '',
            item.nightPremiumIncludedInBase ? 'Noćni rad je uključen u osnovnu zaradu.' : '',
            item.note ? `Napomena: ${item.note}` : '',
          ],
        }))} />
      </PrintSection>
      <PrintSection title="Istorija plate i prevoza">
        <PrintRows empty="Nema posebnih promena plate ili prevoza." items={[
          ...salaryHistory.map(item => ({
            title: `Plata od ${item.effectiveMonth}`,
            lines: [`${item.payMode === 'fixed_monthly' ? 'Mesečna plata' : 'Satnica'}: ${fmtMoney(item.amount, ws.settings.currency)}${item.payMode === 'fixed_monthly' ? '/mes' : '/h'}`, item.note ? `Napomena: ${item.note}` : ''],
          })),
          ...transportHistory.map(item => ({ title: `Prevoz od ${item.effectiveMonth}`, lines: [`${fmtMoney(item.amount, ws.settings.currency)} po pojedinačnoj vožnji`, item.note ? `Napomena: ${item.note}` : ''] })),
        ]} />
      </PrintSection>
      <PrintSection title="Dokumentacija">
        <PrintRows empty="Nema unetih dokumenata." items={documents.map(item => ({
          title: `${item.name} · ${documentCategoryLabels[item.category] ?? item.category}${item.archived ? ' · arhiviran' : ''}`,
          lines: [
            `Unet ${fmtDateTime(item.uploadedAt)} · važi do ${item.expiresAt ? fmtDate(item.expiresAt) : 'bez roka'}`,
            item.notes ? `Napomena: ${item.notes}` : '',
          ],
        }))} />
      </PrintSection>
      <PrintSection title="Odsustva">
        <PrintRows empty="Nema evidentiranih odsustava." items={leaves.map(item => ({
          title: `${leaveTypeLabel[item.type]} · ${leaveStatusLabel[item.status]}`,
          lines: [`${fmtDate(item.startDate)} – ${fmtDate(item.endDate)} · ${dayCount(item.startDate, item.endDate)} dana`, item.note ? `Napomena: ${item.note}` : ''],
        }))} />
      </PrintSection>
      <PrintSection title="Obračunske stavke i isplate">
        <PrintRows empty="Nema unetih korekcija ili isplata." items={[
          ...adjustments.map(item => ({
            title: `${item.month} · ${adjustmentLabels[item.adjustmentType ?? 'other'] ?? 'Ostalo'} · ${item.label}`,
            lines: [fmtMoney(item.amount, ws.settings.currency)],
          })),
          ...payments.map(item => ({
            title: `Isplate ${item.month}`,
            lines: [
              `Preko računa: ${fmtMoney(item.accountAmount, ws.settings.currency)}${item.accountDate ? ` · ${fmtDate(item.accountDate)}` : ''}`,
              `Akontacija: ${fmtMoney(item.advanceAmount ?? 0, ws.settings.currency)}${item.advanceDate ? ` · ${fmtDate(item.advanceDate)}` : ''}`,
              `Akontacija za taksi: ${fmtMoney(item.taxiAdvanceAmount ?? 0, ws.settings.currency)}${item.taxiAdvanceDate ? ` · ${fmtDate(item.taxiAdvanceDate)}` : ''}`,
              item.actualCashPaid == null ? 'Stvarno dato na ruke nije uneto.' : `Stvarno dato na ruke: ${fmtMoney(item.actualCashPaid, ws.settings.currency)}${item.actualCashPaidDate ? ` · ${fmtDate(item.actualCashPaidDate)}` : ''}`,
              item.note ? `Napomena: ${item.note}` : '',
            ],
          })),
          ...offDays.map(item => ({ title: `Slobodni dani ${item.month}`, lines: [offDayLabels[item.policy] ?? item.policy] })),
        ]} />
      </PrintSection>
      <PrintSection title="Pozajmice">
        <PrintRows empty="Nema unetih pozajmica." items={loans.map(item => ({
          title: `${item.startMonth} · ${fmtMoney(item.principal, ws.settings.currency)} · ${item.months} rata`,
          lines: [item.note ? `Napomena: ${item.note}` : ''],
        }))} />
      </PrintSection>
      <PrintSection title="Istorija izmena profila">
        <PrintRows empty="Nema zabeleženih izmena." items={audit.map(item => ({
          title: `${fmtDateTime(item.createdAt)} · ${item.action}`,
          lines: [`${item.actor}${item.detail ? ` · ${item.detail}` : ''}`],
        }))} />
      </PrintSection>
    </>}
    <footer>Štampano {new Intl.DateTimeFormat('sr-Latn-RS', { dateStyle: 'long' }).format(new Date())} · Poverljivi podaci zaposlenog</footer>
  </article>;
}
