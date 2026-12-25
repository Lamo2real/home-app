/** Boot: runtime config (CONTRACT.md §8), sign-in or demo, install-prompt capture (docs/INSTALL-AND-SETTINGS.md "How it installs"), mounting. */
import { StrictMode, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import type { RuntimeConfig } from '../../shared/contract';
import { Auth } from './auth/auth';
import { startInstallCapture } from './lib/install';
import { readInvite } from './lib/invite';
import { forgetPhotos } from './lib/photo-store';
import { keepOneArrow } from './lib/pointer';
import { startClickSounds, startSoundUnlock } from './lib/sound';
import { startUpdates } from './lib/update';
import { DemoProvider } from './providers/demo';
import { HueApiProvider } from './providers/hue-api';
import { Store } from './state/store';
import { BrandMark } from './ui/BrandMark';
import { StoreContext, useAppStore, useApp } from './ui/context';
import { firstLight, followSky } from './ui/look/light';
import { Shell } from './ui/Shell';
import { SignIn } from './ui/SignIn';
import { SnapPage } from './ui/snap/SnapPage';
import { landing } from './ui/settings/routes';
import './styles/app.css';

// Before anything async: the browser may offer its install dialog (beforeinstallprompt) right away.
startInstallCapture();
// The page's light (docs/LOOK.md "One light"), before the first paint: the sky picked last time, or day and night by the clock.
firstLight();
// One arrow, always: the browser never starts a drag of its own, which would bring its own pointer.
keepOneArrow();
// The click sounds' AudioContext starts inside the first tap or key press (iOS needs that).
startSoundUnlock();
// Every button, link, switch, tab and menu item answers a click from here (docs/SOUNDS-AND-CURSOR.md "Click sounds").
startClickSounds();

/** Set by `?demo=1` for the tab's session: the demo home, with no backend. */
const DEMO_KEY = 'lumen.demo';
const DEMO_NEW_KEY = 'lumen.demo.new';

/** Leaving the demo: back to the real app's sign-in. */
function leaveDemo() {
  sessionStorage.removeItem(DEMO_KEY);
  sessionStorage.removeItem(DEMO_NEW_KEY);
  location.assign('/');
}

/** The address from the invite email's link; the link's parts are then taken out of the address bar. */
const invited = readInvite(location.search, location.hash);
if (invited) {
  sessionStorage.removeItem(DEMO_KEY);
  sessionStorage.removeItem(DEMO_NEW_KEY);
  history.replaceState(null, '', '/');
}

async function loadConfig(): Promise<RuntimeConfig | null> {
  const params = new URLSearchParams(location.search);
  if (params.has('demo')) sessionStorage.setItem(DEMO_KEY, '1');
  // `?demo=1&new=1`: the demo as a new person sees it, so the getting-started steps can be walked (docs/GETTING-STARTED.md).
  if (params.has('demo') && params.has('new')) sessionStorage.setItem(DEMO_NEW_KEY, '1');
  if (sessionStorage.getItem(DEMO_KEY)) return null;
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
    const store = new Store(new DemoProvider(undefined, { fresh: sessionStorage.getItem(DEMO_NEW_KEY) === '1' }));
    followSky(store);
    void store.boot();
    return { store, auth: null };
  }
  const auth = new Auth(cfg.auth, cfg.region);
  // Somebody else was signed in on this device: the invite is for the person opening it now.
  if (invited && auth.email?.toLowerCase() !== invited) auth.clear();
  const provider = new HueApiProvider(cfg.apiBase, () => auth.accessToken());
  const store = new Store(provider, { status: auth.hasSession ? 'booting' : 'signed_out' });
  followSky(store);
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
  // Photographs of the home and its place pack never stay on a device you have signed out of (docs/LOOK.md "Photographs", docs/PLACE.md).
  const signOut = auth ? () => { forgetPhotos(); void store.forgetPlace().then(() => auth.signOut()); } : undefined;
  const signIn = () => { store.signedOut(); history.replaceState(null, '', '/'); };

  if (status === 'signed_out' && auth) {
    return <SignIn auth={auth} reason={message} invited={invited} onSignedIn={() => (auth.switched ? location.assign('/') : store.signedIn())} />;
  }
  if (status === 'booting') {
    return <Splash title="Lumen" text="Finding your lights…" />;
  }
  if (status === 'hue_busy') {
    // Hue said "too many requests" before the home loaded: no dead end, the app tries again by itself.
    return (
      <Splash title="Hue is busy" text="Trying again by itself…">
        <button className="btn primary large" onClick={() => { void store.retry(); }}>Try again</button>
      </Splash>
    );
  }
  if (status === 'error') {
    return (
      <Splash title="Can't reach your home right now" text={message ?? 'Something went wrong. Try again.'}>
        <button className="btn primary large" onClick={() => { void store.retry(); }}>Try again</button>
      </Splash>
    );
  }
  // Back from Philips: My lights. Signed in with no bridge yet: Settings is the first stop.
  const to = landing(location.pathname, location.search, status === 'unlinked');
  if (to) history.replaceState(null, '', to);
  return <Shell email={auth?.email} onSignOut={signOut} onSignIn={auth ? signIn : leaveDemo} />;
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

if (location.pathname === '/snap') {
  // The phone camera's page (docs/LAYOUT-IMPORT.md "Phone camera"): no sign-in, no home, only the photo tour.
  void loadConfig().then((cfg) => {
    createRoot(document.getElementById('root')!).render(
      <StrictMode>
        <SnapPage apiBase={cfg?.apiBase ?? null} />
      </StrictMode>,
    );
  });
} else {
  boot().then((ctx) => {
    createRoot(document.getElementById('root')!).render(
      <StrictMode>
        <App ctx={ctx} />
      </StrictMode>,
    );
  });
}

// The service worker, and the new-version pop-up (docs/UPDATES.md): checks on launch, on coming back to
// the foreground, and every 30 minutes. Production only: no worker (and no pop-up) in dev.
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  const start = () => startUpdates(navigator.serviceWorker);
  if (document.readyState === 'complete') start(); else window.addEventListener('load', start);
}
