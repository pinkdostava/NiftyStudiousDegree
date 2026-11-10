import { useEffect, useRef, type ComponentType, type ReactNode } from 'react';
import { ClerkProvider, Show, useClerk } from '@clerk/react';
import { publishableKeyFromHost } from '@clerk/react/internal';
import { shadcn } from '@clerk/themes';
import { srRS } from '@clerk/localizations';
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { Redirect, Route, Switch, useLocation, Router as WouterRouter } from 'wouter';
import { ErrorBoundary } from '@/components/error-boundary';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import NotFound from '@/pages/not-found';
import Landing from '@/pages/landing';
import { SignInPage, SignUpPage } from '@/pages/auth';
import { AppShell } from '@/components/app-shell';
import Dashboard from '@/pages/dashboard';
import EmployeesPage from '@/pages/employees';
import EmployeeProfile from '@/pages/employee-profile';
import DepartmentsPage from '@/pages/departments';
import SchedulePage from '@/pages/schedule';
import AttendanceHistoryPage from '@/pages/attendance-history';
import LeavesPage from '@/pages/leaves';
import PayrollPage from '@/pages/payroll';
import ReportsPage from '@/pages/reports';
import SettingsPage from '@/pages/settings';
import GoogleSheetsPage from '@/pages/google-sheets';
import SetupPage from '@/pages/setup';
import ShiftRequestsPage from '@/pages/shift-requests';
import AssistantPage from '@/pages/assistant';

const queryClient = new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: true } } });

const clerkPubKey = publishableKeyFromHost(
  window.location.hostname,
  import.meta.env.VITE_CLERK_PUBLISHABLE_KEY,
);

const clerkProxyUrl = import.meta.env.VITE_CLERK_PROXY_URL;

const basePath = import.meta.env.BASE_URL.replace(/\/$/, '');

function stripBase(path: string): string {
  return basePath && path.startsWith(basePath)
    ? path.slice(basePath.length) || '/'
    : path;
}

if (!clerkPubKey) {
  throw new Error('Missing VITE_CLERK_PUBLISHABLE_KEY in .env file');
}

const clerkAppearance = {
  theme: shadcn,
  cssLayerName: 'clerk',
  options: {
    logoPlacement: 'inside' as const,
    logoLinkUrl: basePath || '/',
    logoImageUrl: `${window.location.origin}${basePath}/logo.svg`,
  },
  variables: {
    colorPrimary: 'hsl(221 78% 48%)',
    colorForeground: 'hsl(222 38% 14%)',
    colorMutedForeground: 'hsl(218 14% 40%)',
    colorDanger: 'hsl(2 70% 50%)',
    colorBackground: 'hsl(0 0% 100%)',
    colorInput: 'hsl(216 33% 98%)',
    colorInputForeground: 'hsl(222 38% 14%)',
    colorNeutral: 'hsl(218 20% 40%)',
    fontFamily: "'Plus Jakarta Sans', system-ui, sans-serif",
    borderRadius: '0.5rem',
  },
  elements: {
    rootBox: 'w-full flex justify-center',
    cardBox: 'bg-white rounded-2xl w-[420px] max-w-full overflow-hidden border border-[hsl(216_22%_88%)] shadow-sm',
    card: '!shadow-none !border-0 !bg-transparent !rounded-none',
    footer: '!shadow-none !border-0 !bg-transparent !rounded-none',
    headerTitle: 'text-[hsl(222_38%_14%)] font-semibold text-xl',
    headerSubtitle: 'text-[hsl(218_14%_40%)]',
    socialButtonsBlockButtonText: 'text-[hsl(222_38%_14%)] font-medium',
    formFieldLabel: 'text-[hsl(222_30%_22%)] text-xs font-medium',
    footerActionLink: 'text-[hsl(221_78%_45%)] font-semibold',
    footerActionText: 'text-[hsl(218_14%_40%)]',
    dividerText: 'text-[hsl(218_14%_45%)]',
    identityPreviewEditButton: 'text-[hsl(221_78%_45%)]',
    formFieldSuccessText: 'text-emerald-700',
    alertText: 'text-[hsl(222_38%_14%)]',
    logoBox: 'h-10',
    logoImage: 'h-10 w-10',
    socialButtonsBlockButton: 'border border-[hsl(216_22%_86%)] bg-white hover:bg-[hsl(216_33%_97%)]',
    formButtonPrimary: 'bg-[hsl(221_78%_48%)] text-white font-semibold shadow-none',
    formFieldInput: 'border border-[hsl(216_20%_84%)] bg-[hsl(216_33%_98%)] text-[hsl(222_38%_14%)]',
    footerAction: 'bg-[hsl(216_33%_97%)] py-3',
    dividerLine: 'bg-[hsl(216_22%_88%)]',
    alert: 'border border-[hsl(216_22%_88%)] bg-[hsl(214_80%_96%)]',
    otpCodeFieldInput: 'border border-[hsl(216_20%_80%)] text-[hsl(222_38%_14%)]',
    formFieldRow: 'gap-3',
    main: 'gap-5',
  },
};

const localization = {
  ...srRS,
  formFieldLabel__emailAddress: 'Email adresa',
  formFieldInputPlaceholder__emailAddress: 'Unesite email adresu',
  formFieldInputPlaceholder__password: 'Unesite lozinku',
  signIn: {
    ...srRS.signIn,
    start: { ...srRS.signIn?.start, title: 'Prijava u Restoran HR', subtitle: 'Pristup imaju samo nalozi koje je odobrio vlasnik' },
  },
  signUp: {
    ...srRS.signUp,
    start: { ...srRS.signUp?.start, title: 'Aktivacija naloga', subtitle: 'Koristite e-poštu na koju ste pozvani' },
  },
};

function ClerkQueryClientCacheInvalidator() {
  const { addListener } = useClerk();
  const qc = useQueryClient();
  const prevUserIdRef = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    const unsubscribe = addListener(({ user }) => {
      const userId = user?.id ?? null;
      if (prevUserIdRef.current !== undefined && prevUserIdRef.current !== userId) qc.clear();
      prevUserIdRef.current = userId;
    });
    return unsubscribe;
  }, [addListener, qc]);
  return null;
}

function HomeRedirect() {
  return (
    <>
      <Show when="signed-in"><Redirect to="/dashboard" /></Show>
      <Show when="signed-out"><Landing /></Show>
    </>
  );
}

function RoutedErrorBoundary({ children }: { children: ReactNode }) {
  const [location] = useLocation();
  return <ErrorBoundary resetKey={location}>{children}</ErrorBoundary>;
}

function PrivateApp() {
  return (
    <>
      <Show when="signed-out"><Redirect to="/" /></Show>
      <Show when="signed-in">
        <AppShell>
          <RoutedErrorBoundary>
            <Switch>
              <Route path="/dashboard" component={Dashboard} />
              <Route path="/employees" component={EmployeesPage} />
              <Route path="/employees/:id" component={EmployeeProfile} />
              <Route path="/departments" component={DepartmentsPage} />
              <Route path="/schedule" component={SchedulePage} />
              <Route path="/attendance" component={AttendanceHistoryPage} />
              <Route path="/shift-requests" component={ShiftRequestsPage} />
              <Route path="/leaves" component={LeavesPage} />
              <Route path="/payroll" component={PayrollPage} />
              <Route path="/reports" component={ReportsPage} />
              <Route path="/assistant" component={AssistantPage} />
              <Route path="/google-sheets" component={GoogleSheetsPage} />
              <Route path="/settings" component={SettingsPage} />
              <Route path="/setup" component={SetupPage} />
              <Route component={NotFound} />
            </Switch>
          </RoutedErrorBoundary>
        </AppShell>
      </Show>
    </>
  );
}

const privateRoute: ComponentType = PrivateApp;

function ClerkProviderWithRoutes() {
  const [, setLocation] = useLocation();
  return (
    <ClerkProvider
      publishableKey={clerkPubKey}
      proxyUrl={clerkProxyUrl}
      appearance={clerkAppearance}
      signInUrl={`${basePath}/sign-in`}
      signUpUrl={`${basePath}/sign-up`}
      localization={localization}
      routerPush={(to) => setLocation(stripBase(to))}
      routerReplace={(to) => setLocation(stripBase(to), { replace: true })}
    >
      <QueryClientProvider client={queryClient}>
        <ClerkQueryClientCacheInvalidator />
        <TooltipProvider>
          <Switch>
            <Route path="/" component={HomeRedirect} />
            <Route path="/sign-in/*?" component={SignInPage} />
            <Route path="/sign-up/*?" component={SignUpPage} />
            <Route component={privateRoute} />
          </Switch>
          <Toaster />
        </TooltipProvider>
      </QueryClientProvider>
    </ClerkProvider>
  );
}

function App() {
  return (
    <WouterRouter base={basePath}>
      <ClerkProviderWithRoutes />
    </WouterRouter>
  );
}

export default App;
