import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { RuntimeConfig } from '../../shared/contract';
import { Auth } from './auth/auth';
import { DemoProvider } from './providers/demo';
import { HueApiProvider } from './providers/hue-api';
import { Store } from './state/store';
import { BrandMark } from './ui/BrandMark';
import { StoreContext, useAppStore, useApp } from './ui/context';
import { Shell } from './ui/Shell';
import './styles/app.css';

async function loadConfig(): Promise<RuntimeConfig | null> {
  const params = new URLSearchParams(location.search);
  if (params.has('demo')) sessionStorage.setItem('lumen.demo', '1');
  if (sessionStorage.getItem('lumen.demo')) return null;
  try {
    const res = await fetch('/config.json', { cache: 'no-store' });
    if (!res.ok || !(res.headers.get('content-type') ?? '').includes('json')) return null;
    return (await res.json()) as RuntimeConfig;
  } catch {
    return null;
  }
}

type Boot = { store: Store; auth: Auth | null };

async function boot(): Promise<Boot> {
  const cfg = await loadConfig();
  if (!cfg) {
    const store = new Store(new DemoProvider());
    void store.boot();
    return { store, auth: null };
  }
  const auth = new Auth(cfg.auth);
  if (location.pathname === cfg.auth.redirectPath) {
    try {
      const back = await auth.completeSignIn(new URLSearchParams(location.search));
      history.replaceState(null, '', back);
    } catch (e) {
      history.replaceState(null, '', '/');
      sessionStorage.setItem('lumen.authError', e instanceof Error ? e.message : 'Sign-in failed.');
    }
  }
  const provider = new HueApiProvider(cfg.apiBase, () => auth.accessToken());
  const store = new Store(provider, { status: auth.hasSession ? 'booting' : 'signed_out' });
  void store.boot();
  return { store, auth };
}

declare global { interface Window { __lumenStore?: Store } }

function App({ ctx }: { ctx: Boot }) {
  const { store, auth } = ctx;
  window.__lumenStore = store; // for tests and the console
  useEffect(() => {
    const vis = () => store.setVisible(document.visibilityState === 'visible');
    const on = () => store.setOnline(true);
    const off = () => store.setOnline(false);
    document.addEventListener('visibilitychange', vis);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      document.removeEventListener('visibilitychange', vis);
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, [store]);
  return (
    <StoreContext.Provider value={store}>
      <Gate auth={auth} />
    </StoreContext.Provider>
  );
}

function Gate({ auth }: { auth: Auth | null }) {
  const store = useAppStore();
  const status = useApp((s) => s.status);
  const message = useApp((s) => s.message);
  const [authError] = useState(() => { const e = sessionStorage.getItem('lumen.authError'); sessionStorage.removeItem('lumen.authError'); return e; });
  const signIn = auth ? () => void auth.signIn() : undefined;
  const signOut = auth ? () => auth.signOut() : undefined;

  if (status === 'signed_out' && auth) {
    return (
      <Splash title="Your home, lit." text="Sign in to see your apartment and every Hue lamp in it, live.">
        {authError && <p className="notice warn" role="alert" style={{ textAlign: 'left' }}>{authError}</p>}
        <button className="btn primary large" onClick={signIn}>Sign in</button>
        <a className="btn ghost large" href="/?demo=1">Look around the demo</a>
      </Splash>
    );
  }
  if (status === 'booting') {
    return <Splash title="Lumen" text="Finding your lights…" />;
  }
  if (status === 'error') {
    return (
      <Splash title="Can't reach your home right now" text={message ?? 'Something went wrong.'}>
        <button className="btn primary large" onClick={() => { void store.boot(); }}>Try again</button>
      </Splash>
    );
  }
  if (status === 'unlinked') {
    // Signed in, no bridge yet: Settings is the first stop.
    if (location.pathname !== '/settings') history.replaceState(null, '', '/settings' + location.search);
  }
  return <Shell email={auth?.email} onSignOut={signOut} onSignIn={auth ? signIn : () => { sessionStorage.removeItem('lumen.demo'); location.assign('/'); }} />;
}

function Splash({ title, text, children }: { title: string; text: string; children?: React.ReactNode }) {
  return (
    <div className="splash">
      <div className="splash-card">
        <BrandMark />
        <h1 className="splash-title">{title}</h1>
        <p className="splash-text">{text}</p>
        {children && <div className="splash-actions">{children}</div>}
      </div>
    </div>
  );
}

boot().then((ctx) => {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App ctx={ctx} />
    </StrictMode>,
  );
});

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => { void navigator.serviceWorker.register('/sw.js'); });
}
