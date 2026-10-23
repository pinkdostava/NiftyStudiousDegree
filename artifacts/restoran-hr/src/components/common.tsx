import { useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, AlertTriangle, RotateCw, Inbox } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Label } from '@/components/ui/label';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { cn } from '@/lib/utils';
import { monthLabel, shiftMonth, errorMessage } from '@/lib/hr';

export function PageHeader({ title, subtitle, actions, eyebrow }: { title: string; subtitle?: ReactNode; actions?: ReactNode; eyebrow?: string }) {
  return (
    <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between mb-5 rise">
      <div className="min-w-0">
        {eyebrow && <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-primary mb-1">{eyebrow}</div>}
        <h1 className="font-display text-2xl md:text-[28px] font-semibold leading-tight" data-testid="text-page-title">{title}</h1>
        {subtitle && <p className="text-sm text-muted-foreground mt-1 max-w-2xl">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2 no-print">{actions}</div>}
    </div>
  );
}

export function Panel({ title, actions, children, className, bodyClass }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; bodyClass?: string }) {
  return (
    <section className={cn('rounded-xl border bg-card shadow-sm', className)}>
      {(title || actions) && (
        <div className="flex items-center justify-between gap-2 border-b px-4 py-2.5">
          <h2 className="text-[13px] font-semibold tracking-tight">{title}</h2>
          {actions}
        </div>
      )}
      <div className={cn('p-4', bodyClass)}>{children}</div>
    </section>
  );
}

export function Stat({ label, value, hint, delta, testId }: { label: string; value: ReactNode; hint?: ReactNode; delta?: number | null; testId?: string }) {
  return (
    <div className="rounded-xl border bg-card px-4 py-3 shadow-sm" data-testid={testId}>
      <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">{label}</div>
      <div className="mt-1 flex items-baseline gap-2">
        <span className="tnum text-xl font-semibold">{value}</span>
        {delta !== undefined && delta !== null && Number.isFinite(delta) && (
          <span className={cn('tnum text-[11px] font-medium rounded px-1', delta >= 0 ? 'text-emerald-700 bg-emerald-50' : 'text-rose-700 bg-rose-50')}>
            {delta >= 0 ? '+' : ''}{delta.toFixed(1)}%
          </span>
        )}
      </div>
      {hint && <div className="text-[11px] text-muted-foreground mt-0.5">{hint}</div>}
    </div>
  );
}

export function MonthPicker({ value, onChange }: { value: string; onChange: (m: string) => void }) {
  return (
    <div className="inline-flex items-center rounded-lg border bg-card h-9">
      <button type="button" className="h-full px-2 hover:bg-muted rounded-l-lg" onClick={() => onChange(shiftMonth(value, -1))} aria-label="Prethodni mesec" data-testid="button-month-prev"><ChevronLeft className="h-4 w-4" /></button>
      <label className="relative px-2 text-sm font-medium min-w-[128px] text-center cursor-pointer">
        {monthLabel(value)}
        <input type="month" value={value} onChange={(e) => e.target.value && onChange(e.target.value)} className="absolute inset-0 opacity-0 cursor-pointer" data-testid="input-month" />
      </label>
      <button type="button" className="h-full px-2 hover:bg-muted rounded-r-lg" onClick={() => onChange(shiftMonth(value, 1))} aria-label="Sledeći mesec" data-testid="button-month-next"><ChevronRight className="h-4 w-4" /></button>
    </div>
  );
}

export function LoadingBlock({ rows = 6 }: { rows?: number }) {
  return (
    <div className="space-y-2" data-testid="status-loading">
      <Skeleton className="h-8 w-1/3" />
      {Array.from({ length: rows }).map((_, i) => <Skeleton key={i} className="h-10 w-full" />)}
    </div>
  );
}

export function ErrorBlock({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  return (
    <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-6 text-center" data-testid="status-error">
      <AlertTriangle className="mx-auto h-6 w-6 text-destructive" />
      <p className="mt-2 text-sm font-medium">Podaci nisu učitani</p>
      <p className="text-xs text-muted-foreground mt-1">{errorMessage(error)}</p>
      {onRetry && <Button size="sm" variant="outline" className="mt-3" onClick={onRetry} data-testid="button-retry"><RotateCw className="h-3.5 w-3.5 mr-1.5" />Pokušaj ponovo</Button>}
    </div>
  );
}

export function EmptyBlock({ title, text, action, icon }: { title: string; text?: string; action?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed bg-card/60 px-6 py-10 text-center grid-paper" data-testid="status-empty">
      <div className="mx-auto grid h-10 w-10 place-items-center rounded-lg bg-accent text-accent-foreground">{icon ?? <Inbox className="h-5 w-5" />}</div>
      <p className="mt-3 text-sm font-semibold">{title}</p>
      {text && <p className="text-xs text-muted-foreground mt-1 max-w-sm mx-auto">{text}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Field({ label, children, hint, className }: { label: string; children: ReactNode; hint?: string; className?: string }) {
  return (
    <div className={cn('space-y-1.5', className)}>
      <Label className="text-xs font-medium text-muted-foreground">{label}</Label>
      {children}
      {hint && <p className="text-[11px] text-muted-foreground">{hint}</p>}
    </div>
  );
}

export function ConfirmButton({ trigger, title, description, confirmLabel = 'Obriši', onConfirm, destructive = true }: {
  trigger: (open: () => void) => ReactNode; title: string; description: ReactNode; confirmLabel?: string; onConfirm: () => void; destructive?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      {trigger(() => setOpen(true))}
      <AlertDialog open={open} onOpenChange={setOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{title}</AlertDialogTitle>
            <AlertDialogDescription asChild><div>{description}</div></AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel data-testid="button-confirm-cancel">Otkaži</AlertDialogCancel>
            <AlertDialogAction data-testid="button-confirm-ok" className={destructive ? 'bg-destructive text-destructive-foreground hover:bg-destructive/90' : ''} onClick={onConfirm}>{confirmLabel}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

export function Dot({ color, className }: { color?: string; className?: string }) {
  return <span className={cn('inline-block h-2.5 w-2.5 rounded-full shrink-0 ring-1 ring-black/5', className)} style={{ background: color || 'hsl(var(--muted-foreground))' }} />;
}

export function ReadOnlyNote({ text = 'Imate pristup samo za pregled.' }: { text?: string }) {
  return <div className="mb-4 rounded-lg border bg-accent/60 px-3 py-2 text-xs text-accent-foreground">{text}</div>;
}
