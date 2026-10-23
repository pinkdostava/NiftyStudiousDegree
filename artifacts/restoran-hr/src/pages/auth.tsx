import type { ReactNode } from 'react';
import { Link } from 'wouter';
import { SignIn, SignUp } from '@clerk/react';
import { Lock, ArrowLeft } from 'lucide-react';

const basePath = import.meta.env.BASE_URL.replace(/\/$/, '');

function AuthFrame({ children, aside }: { children: ReactNode; aside: string }) {
  return (
    <div className="min-h-[100dvh] grid grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] bg-background">
      <div className="hidden lg:flex flex-col justify-between border-r bg-sidebar p-10 relative overflow-hidden">
        <div className="absolute inset-0 grid-paper opacity-50" />
        <Link href="/" className="relative inline-flex items-center gap-2.5" data-testid="link-auth-home">
          <img src={`${basePath}/logo.svg`} alt="" className="h-8 w-8" /><span className="font-display text-lg font-semibold">Restoran HR</span>
        </Link>
        <div className="relative max-w-md">
          <h2 className="font-display text-4xl font-semibold leading-tight">{aside}</h2>
          <p className="mt-4 text-sm text-muted-foreground">Podaci o osoblju vide samo nalozi koje je vlasnik odobrio. Svaka promena se beleži u dnevniku.</p>
        </div>
        <div className="relative flex items-center gap-1.5 text-xs text-muted-foreground"><Lock className="h-3 w-3" />Zaštićena sesija</div>
      </div>
      <div className="auth-form min-w-0 flex flex-col items-center justify-center px-4 py-10">
        <Link href="/" className="lg:hidden mb-6 inline-flex items-center gap-1 text-xs text-muted-foreground" data-testid="link-auth-back"><ArrowLeft className="h-3 w-3" />Nazad</Link>
        <div className="w-full min-w-0 max-w-[420px]">{children}</div>
      </div>
    </div>
  );
}

export function SignInPage() {
  return <AuthFrame aside="Dobrodošli nazad u kadrovsku knjigu."><SignIn routing="path" path={`${basePath}/sign-in`} signUpUrl={`${basePath}/sign-up`} /></AuthFrame>;
}

export function SignUpPage() {
  return <AuthFrame aside="Aktivirajte nalog na koji vas je vlasnik pozvao."><SignUp routing="path" path={`${basePath}/sign-up`} signInUrl={`${basePath}/sign-in`} /></AuthFrame>;
}
