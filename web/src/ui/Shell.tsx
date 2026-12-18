import { Blinds, CircleCheck, Download, House, LayoutGrid, PencilRuler, Settings2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { DOWNLOADS } from '../lib/downloads';
import { getAppLabel, noteInstalledSeen, useInstall } from '../lib/install';
import { playSound } from '../lib/sound';
import { roomMarks } from '../lib/tour';
import { BrandMark } from './BrandMark';
import { navigate, useApp, useAppStore, viewLight } from './context';
import { GetAppPage } from './GetApp';
import { RoomsPage, ScenesPage } from './Pages';
import { ImportPage } from './import/ImportPage';
import { RoomPhotosPage } from './import/RoomPhotosPage';
import { WindowViewsPage } from './import/WindowViewsPage';
import { PlanPage } from './Plan';
import { screenFor, tabFor } from './settings/routes';
import { SettingsPage } from './settings/SettingsPage';
import { hueNotLinked, Stage } from './Stage';
import { Tour, type TourEngine } from './Tour';
import { UpdatePrompt } from './UpdatePrompt';
import { Indicator, useIndicator, useWave } from './motion';
import { InstallDone, WelcomeCard } from './Welcome';

const TABS = [
  { path: '/', label: 'Home', Icon: House },
  { path: '/rooms', label: 'Rooms', Icon: LayoutGrid },
  { path: '/plan', label: 'Plan', Icon: PencilRuler },
  { path: '/scenes', label: 'Scenes', Icon: Blinds },
  { path: '/settings', label: 'Settings', Icon: Settings2 },
] as const;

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
  const lampOpen = useApp((s) => s.selection !== null);
  const getApp = path === '/get-app';
  // /settings and /settings/<screen> are the Settings tab; /get-app lights it too (on the phone it is
  // reached from Settings) but is its own page, with no 3D view behind it.
  // Plan → "Use my own floor plan" (docs/LAYOUT-IMPORT.md) is part of the Plan tab.
  // A room's photos (docs/ROOM-PHOTOS.md) and a window's views (docs/WINDOW-VIEWS.md) too.
  const importing = path === '/plan/import' || path === '/plan/photos' || path === '/plan/window';
  const tab = importing ? '/plan' : tabFor(path, TABS.map((t) => t.path));
  const current = getApp ? null : tab;
  const screen = screenFor(path) ?? null;
  // The home tour (docs/TOUR.md) is part of the Home tab: /tour falls to '/' in tabFor, so a reload lands in it.
  const touring = path === '/tour';
  const [engine, setEngine] = useState<TourEngine>({ house: null, failed: false, quality: 'high' });

  useEffect(() => { store.select(null); }, [current, store]);
  // The highlight under the chosen tab slides from the old tab to the new one (docs/MOTION.md).
  const [navRef, navBox, navStill] = useIndicator<HTMLElement>(current);
  const [barRef, barBox, barStill] = useIndicator<HTMLElement>(tab);

  return (
    <div className="shell" data-tour={touring || undefined}>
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
              <Icon size={18} strokeWidth={1.8} /> {label}
            </button>
          ))}
        </nav>
        <SideRooms />
        <SideGetApp active={getApp} />
        <SideFoot email={props.email} />
      </aside>

      <main className="main" data-home={current === '/' || undefined}>
        <Stage visible={current === '/'} touring={touring} onEngine={setEngine} />
        {touring && <Tour {...engine} />}
        {current === '/rooms' && <RoomsPage />}
        {current === '/plan' && (!importing ? <PlanPage />
          : path === '/plan/photos' ? <RoomPhotosPage /> : path === '/plan/window' ? <WindowViewsPage /> : <ImportPage />)}
        {current === '/scenes' && <ScenesPage />}
        {current === '/settings' && <SettingsPage {...props} screen={screen} />}
        {getApp && <GetAppPage />}
        {/* Never over a lamp's sheet: the card steps aside while a lamp is chosen and comes back after. */}
        <WelcomeCard visible={current === '/' && !lampOpen && !touring} />
        <UpdatePrompt hold={current === '/plan' || touring} />
        <InstallDone />
        {!online && <div className="toast glass" role="status">You're offline. Lights will update when you're back.</div>}
        {online && hueBusy && !message && (
          <div className="toast glass quiet" role="status">Hue is busy. Lights may be a few seconds behind.</div>
        )}
        {online && message && (
          <div className="toast glass" role="alert">
            <span>{message}</span>
            <button className="btn small ghost" onClick={() => store.dismissMessage()}>Dismiss</button>
          </div>
        )}
      </main>

      <nav className="tabbar" aria-label="Navigation" ref={barRef}>
        <Indicator className="tab-ind" box={barBox} still={barStill} />
        {TABS.map(({ path: p, label, Icon }) => (
          <button key={p} className="tab" aria-current={tab === p ? 'page' : undefined} onClick={() => navigate(p)}>
            <Icon size={22} strokeWidth={1.7} />
            {label}
          </button>
        ))}
      </nav>
    </div>
  );
}

function SideRooms() {
  const store = useAppStore();
  const home = useApp((s) => s.home);
  const focus = useApp((s) => s.focusRoom);
  const state = useApp((s) => s);
  const [wave, startWave] = useWave<string>();
  const layout = useApp((s) => s.layout);
  // Each room's accent dot, as on the Rooms cards, in the tour and on the Home room tags.
  const marks = useMemo(() => roomMarks(layout, home), [layout, home]);
  if (!home) return null;
  return (
    <section className="side-section" aria-label="Rooms">
      <div className="side-head"><span className="side-title">Rooms</span></div>
      <div className="side-list">
        {home.rooms.map((r) => {
          const views = r.lightIds.map((id) => viewLight(state, id)).filter((v) => !!v);
          const on = views.filter((v) => v.shown.on && v.light.reachable);
          const layoutRoom = store.layoutRoomFor(r.id);
          return (
            <div className="side-room" key={r.id} data-focused={!!layoutRoom && focus === layoutRoom} data-wave={wave === r.id || undefined}>
              <button className="side-room-btn" onClick={() => { navigate('/'); store.setFocusRoom(layoutRoom); }}
                aria-label={`Show ${r.name} in the model`} disabled={!layoutRoom && location.pathname === '/'}
                title={layoutRoom ? undefined : `${r.name} isn’t on your floor plan yet. Match it in Settings, My home.`}
                aria-describedby={layoutRoom ? undefined : `side-room-why-${r.id}`}>
                <div className="side-room-name">
                  <span className="side-room-dot" aria-hidden="true" style={{ ['--room' as string]: marks.get(r.id)?.accent }} />{r.name}
                </div>
                <div className="side-room-meta num">
                  <span className="glow-dots" aria-hidden="true">
                    {views.slice(0, 6).map((v, i) => (
                      <span key={v.light.id} className="glow-dot" style={{ ['--i' as string]: i, ...(v.shown.on && v.light.reachable ? { background: v.color, boxShadow: `0 0 6px ${v.color}` } : {}) }} />
                    ))}
                  </span>
                  {on.length ? `${on.length} on` : 'Off'}
                </div>
              </button>
              {!layoutRoom && <span className="sr-only" id={`side-room-why-${r.id}`}>{r.name} isn’t on your floor plan yet. Match it in Settings, My home.</span>}
              <button className="switch small" role="switch" aria-checked={on.length > 0} aria-label={r.name}
                onClick={() => { startWave(r.id); store.setRoomOn(r.id, on.length === 0); }} />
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
      ? <p className="side-installed" role="status"><CircleCheck size={16} strokeWidth={1.8} /> Lumen is installed. Open it from your desktop.</p>
      : null;
  }
  if (downloaded) {
    const d = DOWNLOADS[downloaded.os].main;
    return (
      <div className="side-downloaded" data-testid="side-downloaded">
        <CircleCheck size={14} strokeWidth={1.8} aria-hidden="true" />
        <span className="side-downloaded-text">On this computer</span>
        <a href={d.url} download={d.file} className="side-again" onClick={() => playSound('success')}>Download again</a>
      </div>
    );
  }
  const label = getAppLabel(platform);
  return (
    <button className="nav-item side-getapp" aria-current={active ? 'page' : undefined} onClick={() => navigate('/get-app')}>
      <Download size={18} strokeWidth={1.8} aria-hidden="true" /> <span className="side-getapp-label">{label}</span>
    </button>
  );
}

function SideFoot({ email }: { email?: string }) {
  const mode = useApp((s) => s.mode);
  const lastSync = useApp((s) => s.lastSync);
  const failed = useApp((s) => Object.keys(s.failed).length);
  const notLinked = useApp(hueNotLinked);
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 15000); return () => clearInterval(t); }, []);
  const ago = lastSync ? Math.max(0, Math.round((Date.now() - lastSync) / 1000)) : null;
  return (
    <div className="side-foot">
      <span className="status" data-tone={mode === 'demo' ? 'demo' : notLinked ? 'idle' : failed ? 'bad' : 'ok'}>
        <span className="status-dot" />
        {mode === 'demo' ? 'Demo · pretend lights' : notLinked ? 'Not connected' : failed ? `${failed} not responding` : ago !== null && ago < 20 ? 'Live' : 'Connected'}
      </span>
      {email && <span className="side-email">{email}</span>}
    </div>
  );
}
