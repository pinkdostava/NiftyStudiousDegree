import { Link } from 'wouter';
import { Lock, CalendarRange, Users, Calculator, CalendarDays, ShieldCheck, ArrowRight, KeyRound } from 'lucide-react';

const basePath = import.meta.env.BASE_URL.replace(/\/$/, '');

const MODULES = [
  { icon: Users, t: 'Evidencija osoblja', d: 'Kartoni zaposlenih, sektori i pozicije, istorija promena na jednom mestu.' },
  { icon: CalendarRange, t: 'Mesečni raspored', d: 'Dani po redovima, sektori i smene po kolonama, uz alternativni prikaz po zaposlenima.' },
  { icon: Calculator, t: 'Proverljiv obračun', d: 'Sati, noćni rad i prekovremeni sa obrazloženjem dan po dan. Procena, ne zvanični obračun.' },
  { icon: CalendarDays, t: 'Odsustva i slobodni dani', d: 'Evidencija godišnjih odmora, bolovanja i mesečne kvote slobodnih dana.' },
];

export default function Landing() {
  return (
    <div className="min-h-[100dvh] bg-background">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-5 py-5">
        <div className="flex items-center gap-2.5">
          <img src={`${basePath}/logo.svg`} alt="" className="h-8 w-8" />
          <span className="font-display text-lg font-semibold">Restoran HR</span>
        </div>
        <Link href="/sign-in" className="inline-flex items-center gap-2 rounded-lg border bg-card px-3.5 py-2 text-sm font-medium hover:border-primary/40 transition-colors" data-testid="link-header-sign-in">
          <KeyRound className="h-4 w-4 text-primary" />Prijava
        </Link>
      </header>

      <section className="relative mx-auto max-w-6xl px-5 pt-10 pb-16 md:pt-20 md:pb-24">
        <div className="absolute inset-0 -z-0 grid-paper opacity-60 [mask-image:radial-gradient(ellipse_at_top_left,black,transparent_70%)]" />
        <div className="relative grid gap-12 md:grid-cols-[1.2fr_1fr] items-center">
          <div className="rise">
            <div className="inline-flex items-center gap-2 rounded-full border bg-card px-3 py-1 text-xs font-medium text-muted-foreground">
              <Lock className="h-3 w-3 text-primary" />Zatvoreni sistem, pristup samo po pozivu
            </div>
            <h1 className="font-display mt-5 text-4xl md:text-6xl font-semibold leading-[1.02]">
              Kadrovska knjiga<br />restorana, <span className="text-primary">uredno</span><br />svakog dana.
            </h1>
            <p className="mt-5 max-w-lg text-base text-muted-foreground">
              Interni alat za vlasnika i rukovodioce: osoblje, smene, odsustva i procene zarada na jednom mestu, bez razbacanih tabela i poruka.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link href="/sign-in" className="inline-flex items-center gap-2 rounded-lg bg-primary px-5 py-3 text-sm font-semibold text-primary-foreground shadow-sm hover:bg-primary/90 transition-colors" data-testid="link-hero-sign-in">
                Prijavi se u sistem <ArrowRight className="h-4 w-4" />
              </Link>
              <Link href="/sign-up" className="inline-flex items-center gap-2 rounded-lg border bg-card px-5 py-3 text-sm font-medium hover:border-primary/40 transition-colors" data-testid="link-hero-sign-up">
                Aktiviraj pozvani nalog
              </Link>
            </div>
          </div>

          <div className="rise [animation-delay:120ms]">
            <div className="rounded-2xl border bg-card p-5 shadow-sm">
              <div className="flex items-center gap-2 text-sm font-semibold"><ShieldCheck className="h-4 w-4 text-primary" />Kako je pristup uređen</div>
              <ol className="mt-4 space-y-3">
                {[
                  ['Vlasnik', 'Sve, uključujući zarade, pravila obračuna i korisnike.'],
                  ['Menadžer', 'Zaposleni, raspored i odsustva, bez uvida u zarade.'],
                  ['Pregled', 'Samo čitanje, iznosi zarada skriveni.'],
                  ['Čekiranje', 'Zajednički tablet i lični PIN; samo dolazak i odlazak.'],
                ].map(([r, d], i) => (
                  <li key={r} className="flex gap-3">
                    <span className="tnum grid h-6 w-6 shrink-0 place-items-center rounded-md bg-accent text-[11px] font-semibold text-accent-foreground">{i + 1}</span>
                    <div><div className="text-sm font-medium">{r}</div><div className="text-xs text-muted-foreground">{d}</div></div>
                  </li>
                ))}
              </ol>
              <div className="mt-5 rounded-lg bg-muted px-3 py-2.5 text-xs text-muted-foreground">
                Nalog koji nije odobren od strane vlasnika ne vidi nikakve podatke, čak ni nakon uspešne prijave.
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="border-t bg-card/50">
        <div className="mx-auto grid max-w-6xl gap-px px-5 py-14 md:grid-cols-4">
          {MODULES.map((m) => (
            <div key={m.t} className="p-4">
              <m.icon className="h-5 w-5 text-primary" />
              <h3 className="mt-3 text-sm font-semibold">{m.t}</h3>
              <p className="mt-1 text-sm text-muted-foreground">{m.d}</p>
            </div>
          ))}
        </div>
      </section>

      <footer className="mx-auto max-w-6xl px-5 py-8 text-xs text-muted-foreground flex flex-wrap justify-between gap-2">
        <span>Restoran HR, privatna administracija osoblja</span>
        <span>Procene zarada nisu zvanični obračun plata.</span>
      </footer>
    </div>
  );
}
