import { createContext, useContext, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'wouter';
import { useClerk, useUser } from '@clerk/react';
import { useQueryClient } from '@tanstack/react-query';
import {
  LayoutDashboard, Users, Layers, CalendarRange, Clock3, Plane, Wallet, BarChart3, Settings, LogOut, Menu, ShieldX, Lock, ArrowRight, Sheet as GoogleSheetIcon,
} from 'lucide-react';
import type { Workspace } from '@workspace/api-client-react';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { Button } from '@/components/ui/button';
import { useWorkspace } from '@/hooks/use-hr';
import { roleLabel, errorStatus } from '@/lib/hr';
import { ErrorBlock } from '@/components/common';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import KioskPage from '@/pages/kiosk';

const basePath = import.meta.env.BASE_URL.replace(/\/$/, '');

const WsContext = createContext<Workspace | null>(null);
export function useWs(): Workspace {
  const ws = useContext(WsContext);
  if (!ws) throw new Error('Workspace nije dostupan');
  return ws;
}

const NAV = [
  { href: '/dashboard', label: 'Kontrolna tabla', icon: LayoutDashboard },
  { href: '/employees', label: 'Zaposleni', icon: Users },
  { href: '/departments', label: 'Sektori', icon: Layers },
  { href: '/schedule', label: 'Raspored', icon: CalendarRange },
  { href: '/attendance', label: 'Čekiranja', icon: Clock3 },
  { href: '/shift-requests', label: 'Želje za smene', icon: CalendarRange, ownerOnly: true },
  { href: '/leaves', label: 'Odsustva', icon: Plane },
  { href: '/payroll', label: 'Plate', icon: Wallet },
  { href: '/reports', label: 'Izveštaji', icon: BarChart3 },
  { href: '/google-sheets', label: 'Google Sheets', icon: GoogleSheetIcon },
  { href: '/settings', label: 'Podešavanja', icon: Settings },
];

export function useSignOut() {
  const { signOut } = useClerk();
  const qc = useQueryClient();
  return () => {
    qc.clear();
    void signOut({ redirectUrl: basePath || '/' });
  };
}

function NavList({ onNavigate }: { onNavigate?: () => void }) {
  const [loc] = useLocation();
  const ws = useWs();
  const navItems = NAV.filter(item =>
    (item.href !== '/google-sheets' || import.meta.env.VITE_HIDE_GOOGLE_SHEETS !== '1') &&
    (!('ownerOnly' in item) || !item.ownerOnly || ws.role === 'owner') &&
    (!('ownerOrManager' in item) || !item.ownerOrManager || ws.role === 'owner' || ws.role === 'manager'));
  return (
    <nav className="flex flex-col gap-0.5">
      {navItems.map((n) => {
        const active = loc === n.href || loc.startsWith(n.href + '/');
        const Icon = n.icon;
        return (
          <Link key={n.href} href={n.href} onClick={onNavigate} data-testid={`link-nav-${n.href.slice(1)}`}
            className={cn('group relative flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium transition-colors',
              active ? 'bg-sidebar-accent text-sidebar-accent-foreground' : 'text-sidebar-foreground/80 hover:bg-muted hover:text-foreground')}>
            {active && <span className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r bg-primary" />}
            <Icon className={cn('h-4 w-4 transition-transform group-hover:scale-110', active ? 'text-primary' : 'text-muted-foreground')} />
            {n.label}
          </Link>
        );
      })}
    </nav>
  );
}

function Brand({ name }: { name?: string }) {
  return (
    <Link href="/dashboard" className="flex items-center gap-2.5 px-1" data-testid="link-brand">
      <img src={`${basePath}/logo.svg`} alt="" className="h-8 w-8" />
      <div className="min-w-0 leading-tight">
        <div className="font-display text-[15px] font-semibold">Restoran HR</div>
        <div className="text-[11px] text-muted-foreground truncate max-w-[150px]">{name || 'Privatna administracija'}</div>
      </div>
    </Link>
  );
}

function UserBox({ role }: { role?: Workspace['role'] }) {
  const { user } = useUser();
  const signOut = useSignOut();
  const email = user?.primaryEmailAddress?.emailAddress ?? '';
  return (
    <div className="rounded-lg border bg-card p-2.5">
      <div className="flex items-center gap-2">
        <div className="grid h-8 w-8 place-items-center rounded-md bg-primary/10 text-primary text-xs font-semibold">{(email[0] ?? '?').toUpperCase()}</div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-xs font-medium" data-testid="text-user-email">{email}</div>
          {role && <div className="text-[11px] text-muted-foreground" data-testid="text-user-role">{roleLabel[role]}</div>}
        </div>
        <Button size="icon" variant="ghost" className="h-8 w-8" onClick={signOut} title="Odjava" data-testid="button-sign-out"><LogOut className="h-4 w-4" /></Button>
      </div>
    </div>
  );
}

function NoAccess() {
  const { user } = useUser();
  const signOut = useSignOut();
  return (
    <div className="min-h-[100dvh] grid place-items-center bg-background grid-paper px-4">
      <div className="w-full max-w-md rounded-2xl border bg-card p-8 shadow-sm rise" data-testid="screen-no-access">
        <div className="grid h-11 w-11 place-items-center rounded-xl bg-destructive/10 text-destructive"><ShieldX className="h-5 w-5" /></div>
        <h1 className="font-display text-2xl font-semibold mt-4">Nalog nema pristup</h1>
        <p className="text-sm text-muted-foreground mt-2">
          Prijavljeni ste kao <span className="font-medium text-foreground">{user?.primaryEmailAddress?.emailAddress}</span>, ali ovaj nalog nije na listi ovlašćenih korisnika restorana.
        </p>
        <p className="text-sm text-muted-foreground mt-2">Zamolite vlasnika da vas doda u Podešavanjima pod Korisnici i uloge, ili se prijavite drugim nalogom.</p>
        <Button className="mt-6 w-full" onClick={signOut} data-testid="button-no-access-signout"><LogOut className="h-4 w-4 mr-2" />Odjavi se i promeni nalog</Button>
      </div>
    </div>
  );
}

function ShellSkeleton() {
  return (
    <div className="min-h-[100dvh] flex bg-background">
      <div className="hidden md:block w-60 border-r bg-sidebar p-4 space-y-3">{Array.from({ length: 10 }).map((_, i) => <Skeleton key={i} className="h-8" />)}</div>
      <div className="flex-1 p-6 space-y-3"><Skeleton className="h-8 w-64" /><div className="grid grid-cols-2 md:grid-cols-4 gap-3">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-20" />)}</div><Skeleton className="h-72" /></div>
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const ws = useWorkspace();
  const [open, setOpen] = useState(false);
  const [loc] = useLocation();

  if (ws.isLoading) return <ShellSkeleton />;
  const st = errorStatus(ws.error);
  if (st === 403) return <NoAccess />;
  if (ws.isError || !ws.data) return <div className="min-h-[100dvh] grid place-items-center p-6"><div className="max-w-md w-full"><ErrorBlock error={ws.error} onRetry={() => ws.refetch()} /></div></div>;
  const data = ws.data;
  if (data.role === 'kiosk') return <KioskPage />;

  return (
    <WsContext.Provider value={data}>
      <div className="min-h-[100dvh] bg-background">
        <aside className="hidden md:flex fixed inset-y-0 left-0 w-60 flex-col border-r bg-sidebar px-3 py-4 gap-5">
          <Brand name={data.settings.restaurantName} />
          <div className="flex-1 overflow-y-auto"><NavList /></div>
          <div className="flex items-center gap-1.5 px-1 text-[11px] text-muted-foreground"><Lock className="h-3 w-3" />Privatni podaci, samo ovlašćeni</div>
          <UserBox role={data.role} />
        </aside>
        <header className="md:hidden sticky top-0 z-30 flex items-center justify-between border-b bg-background/90 backdrop-blur px-3 h-14">
          <Brand name={data.settings.restaurantName} />
          <Button variant="ghost" size="icon" onClick={() => setOpen(true)} data-testid="button-mobile-menu" aria-label="Meni"><Menu className="h-5 w-5" /></Button>
        </header>
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetContent side="left" className="w-72 bg-sidebar p-3 flex flex-col gap-4">
            <SheetTitle className="sr-only">Navigacija</SheetTitle>
            <Brand name={data.settings.restaurantName} />
            <div className="flex-1 overflow-y-auto"><NavList onNavigate={() => setOpen(false)} /></div>
            <UserBox role={data.role} />
          </SheetContent>
        </Sheet>
        <main className="md:pl-60">
          {!data.settings.setupComplete && loc !== '/setup' && (
            <div className="border-b bg-accent/70 px-4 md:px-8 py-2 text-xs text-accent-foreground flex items-center justify-between gap-3 no-print">
              <span>Početno podešavanje nije završeno. Unesite naziv restorana, pravila obračuna i sektore.</span>
              <Link href="/setup" className="inline-flex items-center gap-1 font-semibold whitespace-nowrap" data-testid="link-setup-banner">Nastavi <ArrowRight className="h-3 w-3" /></Link>
            </div>
          )}
          <div className="px-4 md:px-8 py-5 md:py-7 max-w-[1500px]">{children}</div>
        </main>
      </div>
    </WsContext.Provider>
  );
}
