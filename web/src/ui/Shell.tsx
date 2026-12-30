/** The frame round every screen (docs/LOOK.md "The frame"): the side wall with its six keys on a computer, five keys along the bottom of a phone. */
import { AlarmClock, CircleCheck, Download, House, Lamp, LayoutGrid, PencilRuler, SlidersHorizontal } from 'lucide-react';
import { useEffect, useState } from 'react';
import { DOWNLOADS } from '../lib/downloads';
import { listedGroups } from '../lib/groups';
import { getAppLabel, noteInstalledSeen, useInstall } from '../lib/install';
import { phoneGuide } from '../lib/phone-guide';
import { playSound } from '../lib/sound';
import { BrandMark } from './BrandMark';
import { navigate, useApp, useAppStore, viewLight } from './context';
import { GetAppPage } from './GetApp';
import { goId } from '../lib/shortcuts';
import { GoPage } from './GoPage';
import { AutomationsScreen } from './automations/AutomationsScreen';
import { RoomScreen } from './rooms/RoomScreen';
import { RoomsPage, ScenesPage } from './Pages';
import { UndoBar } from './UndoBar';
import { ImportPage } from './import/ImportPage';
import { RoomPhotosPage } from './import/RoomPhotosPage';
import { WindowViewsPage } from './import/WindowViewsPage';
import { Opal, useGlow } from './parts/lamp';
import { lampRows } from './parts/room';
import { PlanPage } from './Plan';
import { ScanFlow } from './ScanFlow';
import { roomOf, screenFor, screenLabel, SETTINGS, tabFor } from './settings/routes';
import { SettingsPage } from './settings/SettingsPage';
import { hueNotLinked, Stage } from './Stage';
import { Tour, type TourEngine } from './Tour';
import { UpdatePrompt } from './UpdatePrompt';
import { Indicator, useIndicator, useWave } from './motion';
import { InstallDone, WelcomeCard } from './Welcome';

const TABS = [
  { path: '/', label: 'Home', Icon: House },
  { path: '/rooms', label: 'Rooms', Icon: LayoutGrid },
  { path: '/scenes', label: 'Scenes', Icon: Lamp },
  { path: '/clock', label: 'Clock', Icon: AlarmClock },
  { path: '/plan', label: 'Plan', Icon: PencilRuler },
  { path: '/settings', label: 'Settings', Icon: SlidersHorizontal },
] as const;
/** A phone's bar has no Plan: it opens from Settings ("Draw my home"), and the Settings tab is lit there. */
const BAR = TABS.filter((t) => t.path !== '/plan');

/** What each page of its own is called in the browser's tab, its history and to a screen reader. */
const PAGES: Record<string, string> = {
  '/tour': 'Tour of your home', '/get-app': 'Get the app', '/plan/import': 'Use my own floor plan', '/plan/photos': 'Photos of a room', '/plan/window': 'Views out of a window',
};
export function pageTitle(path: string): string {
  const screen = screenFor(path);
  if (goId(path)) return 'Button, Lumen';
  return `${PAGES[path] ?? (screen ? screenLabel(screen) : TABS.find((t) => t.path === tabFor(path, TABS.map((x) => x.path)))!.label)}, Lumen`;
}

function usePath() {
  const [path, setPath] = useState(location.pathname);
  useEffect(() => {
    const on = () => setPath(location.pathname);
    window.addEventListener('popstate', on);
    return () => window.removeEventListener('popstate', on);
  }, []);
  return path;
}

export function Shell(props: { email?: string; onSignOut?: () => void; onSignIn?: () => void }) {
  const path = usePath();
  const store = useAppStore();
  const message = useApp((s) => s.message);
  const online = useApp((s) => s.online);
  const hueBusy = useApp((s) => s.hueBusy);
  const demo = useApp((s) => s.mode === 'demo'); // pretend lamps need no internet
  const lampOpen = useApp((s) => s.selection !== null);
  const notSaved = useApp((s) => s.notSaved);
  const scanning = useApp((s) => s.scanning);
  const getApp = path === '/get-app';
  // /settings and /settings/<screen> are the Settings tab; /get-app lights it too (on the phone it is
  // reached from Settings) but is its own page, with no 3D view behind it.
  // Plan → "Use my own floor plan" (docs/LAYOUT-IMPORT.md) is part of the Plan tab.
  // A room's photos (docs/ROOM-PHOTOS.md) and a window's views (docs/WINDOW-VIEWS.md) too.
  const importing = path === '/plan/import' || path === '/plan/photos' || path === '/plan/window';
  const tab = importing ? '/plan' : tabFor(path, TABS.map((t) => t.path));
  const current = getApp ? null : tab;
  const barTab = tab === '/plan' ? SETTINGS : tab;
  const room = roomOf(path);
  const screen = screenFor(path) ?? null;
  // The home tour (docs/TOUR.md) is part of the Home tab: /tour falls to '/' in tabFor, so a reload lands in it.
  const touring = path === '/tour';
  // A button's link (/go/<id>) is a page of its own, with no tabs.
  const go = goId(path);
  const [engine, setEngine] = useState<TourEngine>({ house: null, failed: false, quality: 'high' });

  useEffect(() => { store.select(null); }, [current, store]);
  // Signed out again, the page is plain Lumen, as index.html has it.
  // A button's own page takes the button's name (ui/GoPage.tsx).
  useEffect(() => { if (!goId(path)) document.title = pageTitle(path); return () => { document.title = 'Lumen'; }; }, [path]);
  // The highlight under the chosen tab slides from the old tab to the new one (docs/MOTION.md).
  const [navRef, navBox, navStill] = useIndicator<HTMLElement>(current);
  const [barRef, barBox, barStill] = useIndicator<HTMLElement>(barTab);

  return (
    <div className="shell" data-tour={touring || undefined} data-go={go ? true : undefined}>
      <aside className="sidebar" aria-label="Navigation">
        <div className="brand">
          <BrandMark />
          <div>
            <div className="brand-name">Lumen</div>
            <div className="brand-sub">Your home, lit</div>
          </div>
        </div>
        <nav className="nav" ref={navRef}>
          <Indicator className="nav-ind" box={navBox} still={navStill} />
          {TABS.map(({ path: p, label, Icon }) => (
            <button key={p} className="nav-item" aria-current={current === p ? 'page' : undefined} onClick={() => navigate(p)}>
              <Icon size={20} strokeWidth={1.9} aria-hidden="true" /> <span>{label}</span>
            </button>
          ))}
        </nav>
        <SideRooms />
        <SideGetApp active={getApp} />
        <SideFoot email={props.email} />
      </aside>

      <main className="main" data-home={current === '/' || undefined}>
        {current === '/' && !touring && !go && <h1 className="sr-only">Home</h1>}
        <Stage visible={current === '/' && !go} touring={touring} onEngine={setEngine} />
        {touring && <Tour {...engine} />}
        {current === '/rooms' && (room ? <RoomScreen key={room} groupId={room} onClose={() => navigate('/rooms')} /> : <RoomsPage />)}
        {current === '/plan' && (!importing ? <PlanPage />
          : path === '/plan/photos' ? <RoomPhotosPage /> : path === '/plan/window' ? <WindowViewsPage /> : <ImportPage />)}
        {current === '/scenes' && <ScenesPage />}
        {current === '/clock' && <AutomationsScreen />}
        {current === '/settings' && <SettingsPage {...props} screen={screen} />}
        {getApp && <GetAppPage />}
        {/* Never over a lamp's sheet: the card steps aside while a lamp is chosen and comes back after. */}
        <WelcomeCard visible={current === '/' && !lampOpen && !touring && !go} />
        {go && <GoPage key={go} id={go} />}
        <UndoBar />
        <UpdatePrompt hold={current === '/plan' || touring} />
        <InstallDone />
        {scanning && <ScanFlow />}
        {!online && !demo && <OfflineNote notSaved={notSaved && current === '/plan'} />}
        {/* On the Plan a change the server does not have yet keeps its small sign, also after Dismiss. */}
        {online && notSaved && current === '/plan' && !message && (
          <div className="toast glass quiet offline" data-small role="status"><span className="led warn" aria-hidden="true" />Not saved yet</div>
        )}
        {online && hueBusy && !message && !(notSaved && current === '/plan') && (
          <div className="toast glass quiet" role="status">Hue is busy. Lights may be a few seconds behind.</div>
        )}
        {online && message && (
          <div className="toast glass" role="alert">
            <span className="led warn" aria-hidden="true" />
            <span>{message}</span>
            <button className="btn" onClick={() => store.dismissMessage()}>Dismiss</button>
          </div>
        )}
      </main>

      <nav className="tabbar" aria-label="Navigation" ref={barRef}>
        <Indicator className="tab-ind" box={barBox} still={barStill} />
        {BAR.map(({ path: p, label, Icon }) => (
          <button key={p} className="tab" aria-current={barTab === p ? 'page' : undefined} onClick={() => navigate(p)}>
            <Icon size={22} strokeWidth={1.8} aria-hidden="true" />
            {label}
          </button>
        ))}
      </nav>
    </div>
  );
}

/** How long the whole sentence stands before it is the one word. */
const OFFLINE_MS = 6000;

/** No internet: said in full, then a small mark that stays. A lamp that could not be asked says it in full again. Nothing to press, so it catches no press. */
export function OfflineNote({ notSaved }: { notSaved?: boolean }) {
  const failed = useApp((s) => Object.keys(s.failed).join());
  const [small, setSmall] = useState(false);
  useEffect(() => {
    setSmall(false);
    const t = setTimeout(() => setSmall(true), OFFLINE_MS);
    return () => clearTimeout(t);
  }, [failed]);
  return (
    <div className="toast glass quiet offline" role="status" data-small={small || undefined}>
      {small ? <><span className="led" aria-hidden="true" />{notSaved ? 'Offline, not saved yet' : 'Offline'}</>
        : notSaved ? "You're offline. Your floor plan is not saved yet." : "You're offline. Lights will update when you're back."}
    </div>
  );
}

function SideRooms() {
  const store = useAppStore();
  const home = useApp((s) => s.home);
  const focus = useApp((s) => s.focusRoom);
  const state = useApp((s) => s);
  const [wave, startWave] = useWave<string>();
  const glow = useGlow();
  if (!home) return null;
  return (
    <section className="side-section" aria-label="Rooms">
      <h2 className="side-title">Rooms</h2>
      <div className="side-list">
        {listedGroups(home, state.prefs).filter((g) => g.kind === 'room').map((r) => {
          const views = r.lightIds.map((id) => viewLight(state, id)).filter((v) => !!v);
          const on = views.filter((v) => v.shown.on && v.light.reachable);
          // The room shows the colour of its first lamp that is on.
          const own = on[0] ? glow(on[0].shown) : undefined;
          const layoutRoom = store.layoutRoomFor(r.id);
          return (
            <div className="side-room" key={r.id} data-focused={!!layoutRoom && focus === layoutRoom} data-wave={wave === r.id || undefined}>
              <button className="side-room-btn" onClick={() => { navigate('/'); store.setFocusRoom(layoutRoom); }}
                aria-label={`Show ${r.name} in the model`} disabled={!layoutRoom && location.pathname === '/'}
                title={layoutRoom ? undefined : `${r.name} isn’t on your floor plan yet. Match it in Settings, My home.`}
                aria-describedby={layoutRoom ? undefined : `side-room-why-${r.id}`}>
                <Opal on={on.length > 0} glow={own} />
                <span className="side-room-text">
                  <span className="side-room-name">{r.name}</span>
                  <span className="side-room-meta num">{on.length ? `${lampRows(views, state.layout.fixtures).rowsLit} on` : views.length ? 'Off' : 'No lamps yet'}</span>
                </span>
              </button>
              {!layoutRoom && <span className="sr-only" id={`side-room-why-${r.id}`}>{r.name} isn’t on your floor plan yet. Match it in Settings, My home.</span>}
              {views.length > 0 && <button className="switch" role="switch" aria-checked={on.length > 0} aria-label={r.name} style={own}
                onClick={() => { startWave(r.id); store.setRoomOn(r.id, on.length === 0); }} />}
            </div>
          );
        })}
      </div>
    </section>
  );
}

/**
 * "Download for Mac", on one line, until Lumen is installed; then, once, a quiet line saying so.
 * After a download from this browser: "On this computer", with a small "Download again" link on
 * the same row (docs/DESKTOP-APP.md).
 */
function SideGetApp({ active }: { active: boolean }) {
  const { installed, running, installedNote, platform, downloaded } = useInstall();
  useEffect(() => { if (installedNote) noteInstalledSeen(); }, [installedNote]);
  if (running) return null;
  if (installed) {
    return installedNote
      ? <p className="side-installed" role="status"><CircleCheck size={16} strokeWidth={1.8} /> Lumen is installed. Open it from your {phoneGuide(platform) ? 'Home Screen' : 'desktop'}.</p>
      : null;
  }
  if (downloaded) {
    const d = DOWNLOADS[downloaded.os].main;
    return (
      <div className="side-downloaded" data-testid="side-downloaded">
        <CircleCheck size={18} strokeWidth={1.8} aria-hidden="true" />
        <span className="side-downloaded-text">On this computer</span>
        <a href={d.url} download={d.file} className="side-again" onClick={() => playSound('success')}>Download again</a>
      </div>
    );
  }
  const label = getAppLabel(platform);
  return (
    <button className={active ? 'btn primary side-getapp' : 'btn side-getapp'} aria-current={active ? 'page' : undefined} onClick={() => navigate('/get-app')}>
      <Download size={20} strokeWidth={1.8} aria-hidden="true" /> <span className="side-getapp-label">{label}</span>
    </button>
  );
}

function SideFoot({ email }: { email?: string }) {
  const mode = useApp((s) => s.mode);
  const lastSync = useApp((s) => s.lastSync);
  const failed = useApp((s) => Object.keys(s.failed).length);
  const notLinked = useApp(hueNotLinked);
  const online = useApp((s) => s.online);
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 15000); return () => clearInterval(t); }, []);
  const ago = lastSync ? Math.max(0, Math.round((Date.now() - lastSync) / 1000)) : null;
  return (
    <div className="side-foot">
      <span className="status" data-tone={mode === 'demo' ? 'demo' : notLinked || !online ? 'idle' : failed ? 'bad' : 'ok'}>
        <span className="status-dot" />
        {mode === 'demo' ? 'Demo, pretend lights' : !online ? 'Offline' : notLinked ? 'Not connected' : failed ? `${failed} not responding` : ago !== null && ago < 20 ? 'Live' : 'Connected'}
      </span>
      {email && <span className="side-email">{email}</span>}
    </div>
  );
}
