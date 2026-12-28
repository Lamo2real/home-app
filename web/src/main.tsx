/** Boot: runtime config (CONTRACT.md §8), sign-in or demo, install-prompt capture (docs/INSTALL-AND-SETTINGS.md "How it installs"), mounting. */
import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Auth } from './auth/auth';
import { readConfig, type BootConfig } from './lib/boot-config';
import { needsTick, sendTick } from './lib/consent';
import { importsForDemo } from './lib/import-store';
import { startInstallCapture } from './lib/install';
import { goId } from './lib/shortcuts';
import { readInvite } from './lib/invite';
import { forgetPhotos } from './lib/photo-store';
import { keepFileDrops, keepOneArrow } from './lib/pointer';
import { startClickSounds, startSoundUnlock } from './lib/sound';
import { startUpdates } from './lib/update';
import { DemoProvider } from './providers/demo';
import { HueApiProvider } from './providers/hue-api';
import { NETWORK_TEXT } from './providers/types';
import { Store } from './state/store';
import { BrandMark } from './ui/BrandMark';
import { ConsentGate } from './ui/ConsentGate';
import { StoreContext, useAppStore, useApp } from './ui/context';
import { firstLight, followSky } from './ui/look/light';
import { Shell } from './ui/Shell';
import { SignIn } from './ui/SignIn';
import { SnapPage } from './ui/snap/SnapPage';
import { TermsPage } from './ui/TermsPage';
import { UnsubscribePage } from './ui/UnsubscribePage';
import { ConfirmDialog } from './ui/settings/ConfirmDialog';
import { FirstStop } from './ui/settings/routes';
import './styles/app.css';

// A button's own page (/go/<id>): without the manifest, a Home Screen icon made there keeps this address.
if (goId(location.pathname)) document.querySelector('link[rel="manifest"]')?.remove();
// Before anything async: the browser may offer its install dialog (beforeinstallprompt) right away.
startInstallCapture();
// The page's light (docs/LOOK.md "One light"), before the first paint: the sky picked last time, or day and night by the clock.
firstLight();
// One arrow, always: the browser never starts a drag of its own, which would bring its own pointer.
keepOneArrow();
// A dropped file never takes Lumen's place in the window.
keepFileDrops();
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

/** The address from the invite email's link; `boot` then takes the link's parts out of the address bar. */
const invited = readInvite(location.search, location.hash);
if (invited) {
  sessionStorage.removeItem(DEMO_KEY);
  sessionStorage.removeItem(DEMO_NEW_KEY);
}

async function loadConfig(): Promise<BootConfig> {
  const params = new URLSearchParams(location.search);
  if (params.has('demo')) sessionStorage.setItem(DEMO_KEY, '1');
  // `?demo=1&new=1`: the demo as a new person sees it, so the getting-started steps can be walked (docs/GETTING-STARTED.md).
  if (params.has('demo') && params.has('new')) sessionStorage.setItem(DEMO_NEW_KEY, '1');
  if (sessionStorage.getItem(DEMO_KEY)) return { kind: 'none' };
  return readConfig();
}

type Boot = { store: Store; auth: Auth | null; provider?: HueApiProvider };

async function boot(): Promise<Boot | null> {
  const found = await loadConfig();
  if (found.kind === 'unreachable') return null; // an invite stays in the address for the next try
  if (invited) history.replaceState(null, '', '/');
  if (found.kind === 'none') {
    importsForDemo(true);
    const store = new Store(new DemoProvider(undefined, { fresh: sessionStorage.getItem(DEMO_NEW_KEY) === '1' }));
    followSky(store);
    void store.boot();
    return { store, auth: null };
  }
  const cfg = found.config;
  const auth = new Auth(cfg.auth, cfg.region);
  // Somebody else was signed in on this device: the invite is for the person opening it now.
  if (invited && auth.email?.toLowerCase() !== invited) auth.end();
  const provider = new HueApiProvider(cfg.apiBase, () => auth.accessToken());
  const store = new Store(provider, { status: auth.hasSession ? 'booting' : 'signed_out', stillHere: () => auth.follow() });
  // Another window signed out, or somebody else signed in: nothing more is saved from this one, and it starts again.
  auth.onMoved = () => { store.signedOut(); forgetPhotos(); location.assign('/'); };
  auth.watch();
  followSky(store);
  void store.boot();
  return { store, auth, provider };
}

declare global { interface Window { __lumenStore?: Store } }

function App({ ctx }: { ctx: Boot }) {
  const { store, auth, provider } = ctx;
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
      <Gate auth={auth} provider={provider} />
    </StoreContext.Provider>
  );
}

/** Where this start opens (settings/routes.ts). */
const firstStop = new FirstStop();

function Gate({ auth, provider }: Pick<Boot, 'auth' | 'provider'>) {
  const store = useAppStore();
  const status = useApp((s) => s.status);
  const message = useApp((s) => s.message);
  const unticked = useApp((s) => needsTick(s.me));
  const bridgeSilent = useApp((s) => s.bridgeSilent);
  const lampsLost = useApp((s) => s.lampsLost);
  /** Ticked here: if the home can't be reached after that, the screen says so and doesn't ask for the tick again. */
  const [agreed, setAgreed] = useState(false);
  // Photographs of the home and its place pack never stay on a device you have signed out of (docs/LOOK.md "Photographs", docs/PLACE.md).
  const signOut = auth ? () => { forgetPhotos(); void store.forgetPlace().then(() => auth.signOut()); } : undefined;
  const signIn = () => { store.signedOut(); history.replaceState(null, '', '/'); };

  if (status === 'signed_out' && auth) {
    firstStop.again();
    const signedIn = async () => {
      // The box ticked at sign-up is recorded before anything of a home is asked for (docs/SIGNUP.md "The consent record").
      if (provider) await sendTick(provider, auth.email);
      if (auth.switched) location.assign('/'); else void store.signedIn();
    };
    return <SignIn auth={auth} reason={message} invited={invited} onSignedIn={signedIn} />;
  }
  if (status === 'booting') {
    return <Splash title="Lumen" text="Finding your lights…" />;
  }
  if (unticked && provider && signOut && !(agreed && status === 'error')) {
    // Before anything of a home: without the tick the API refuses all of it (docs/SIGNUP.md "The gate").
    return <ConsentGate api={provider} email={auth?.email} onTicked={() => { setAgreed(true); void store.retry(); }} onSignOut={signOut} />;
  }
  // Never stuck here: somebody signed in with the wrong account, or with a bridge that stays away, can leave.
  const leave = signOut && <SignOutKey onSignOut={signOut} />;
  if (status === 'hue_busy') {
    // Hue said "too many requests" before the home loaded: no dead end, the app tries again by itself.
    return (
      <Splash title="Hue is busy" text="Trying again by itself…">
        <button className="btn primary large" onClick={() => { void store.retry(); }}>Try again</button>
        {leave}
      </Splash>
    );
  }
  if (status === 'error') {
    return (
      <Splash title="Can't reach your home right now" text={message ?? 'Something went wrong. Try again.'}>
        <button className="btn primary large" onClick={() => { void store.retry(); }}>Try again</button>
        {/* A bridge that was replaced never answers again: the way to connect the new one (docs/HUE.md). */}
        {bridgeSilent && (
          <button className="btn large" onClick={() => { history.replaceState(null, '', '/settings/lights'); store.openWithoutLamps(); }}>Connect my lights again</button>
        )}
        {leave}
      </Splash>
    );
  }
  // Back from Philips: My lights. Signed in with no bridge yet: Settings is the first stop. Lamps that were
  // disconnected are said so where the person is, on Home, with the button to connect them again.
  const to = firstStop.to(location.pathname, location.search, status === 'unlinked' && !lampsLost);
  if (to) history.replaceState(null, '', to);
  return <Shell email={auth?.email} onSignOut={signOut} onSignIn={auth ? signIn : leaveDemo} />;
}

/** "Sign out…", asked twice, as in Settings → Me. */
function SignOutKey({ onSignOut }: { onSignOut: () => void }) {
  const [asking, setAsking] = useState(false);
  return (
    <>
      <button className="btn large" onClick={() => setAsking(true)}>Sign out…</button>
      {asking && (
        <ConfirmDialog title="Sign out of Lumen?" confirmLabel="Yes, sign me out"
          onConfirm={() => { setAsking(false); onSignOut(); }} onCancel={() => setAsking(false)}>
          <p>You will need your email and password to come back in. Your lights and your home stay just as they are.</p>
        </ConfirmDialog>
      )}
    </>
  );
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

/** Nothing of this device's own to open yet, and no way to ask: it starts by itself when the internet is back. */
function Unreachable() {
  useEffect(() => {
    const again = () => location.reload();
    window.addEventListener('online', again);
    return () => window.removeEventListener('online', again);
  }, []);
  return (
    <Splash title="Can't reach Lumen right now" text={NETWORK_TEXT}>
      <button className="btn primary large" onClick={() => location.reload()}>Try again</button>
    </Splash>
  );
}

/** Pages for anybody: no sign-in, no home (docs/SIGNUP.md "Terms and privacy" and "Stop emails"). */
const publicPath = location.pathname.replace(/\/+$/, '');

if (publicPath === '/terms') {
  createRoot(document.getElementById('root')!).render(<StrictMode><TermsPage /></StrictMode>);
} else if (publicPath === '/unsubscribe') {
  // The real API also in a tab that has been in the demo: the link is from an email.
  void readConfig().then((found) => {
    createRoot(document.getElementById('root')!).render(
      <StrictMode>
        {found.kind === 'unreachable' ? <Unreachable /> : <UnsubscribePage apiBase={found.kind === 'config' ? found.config.apiBase : null} />}
      </StrictMode>,
    );
  });
} else if (location.pathname === '/snap') {
  // The phone camera's page (docs/LAYOUT-IMPORT.md "Phone camera"): no sign-in, no home, only the photo tour.
  void loadConfig().then((found) => {
    createRoot(document.getElementById('root')!).render(
      <StrictMode>
        {found.kind === 'unreachable' ? <Unreachable /> : <SnapPage apiBase={found.kind === 'config' ? found.config.apiBase : null} />}
      </StrictMode>,
    );
  });
} else {
  boot().then((ctx) => {
    createRoot(document.getElementById('root')!).render(
      <StrictMode>
        {ctx ? <App ctx={ctx} /> : <Unreachable />}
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
