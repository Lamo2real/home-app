import { Blinds, House, LayoutGrid, PencilRuler, Settings2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { BrandMark } from './BrandMark';
import { navigate, useApp, useAppStore, viewLight } from './context';
import { RoomsPage, ScenesPage, SettingsPage } from './Pages';
import { PlanPage } from './Plan';
import { hueNotLinked, Stage } from './Stage';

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
  const current = TABS.find((t) => t.path === path)?.path ?? '/';

  useEffect(() => { store.select(null); }, [current, store]);

  return (
    <div className="shell">
      <aside className="sidebar" aria-label="Navigation">
        <div className="brand">
          <BrandMark />
          <div>
            <div className="brand-name">Lumen</div>
            <div className="brand-sub">Your home, lit</div>
          </div>
        </div>
        <nav className="nav">
          {TABS.map(({ path: p, label, Icon }) => (
            <button key={p} className="nav-item" aria-current={current === p ? 'page' : undefined} onClick={() => navigate(p)}>
              <Icon size={18} strokeWidth={1.8} /> {label}
            </button>
          ))}
        </nav>
        <SideRooms />
        <SideFoot email={props.email} />
      </aside>

      <main className="main">
        <Stage visible={current === '/'} />
        {current === '/rooms' && <RoomsPage />}
        {current === '/plan' && <PlanPage />}
        {current === '/scenes' && <ScenesPage />}
        {current === '/settings' && <SettingsPage {...props} />}
        {!online && <div className="toast glass" role="status">You're offline. Lights will update when you're back.</div>}
        {online && message && (
          <div className="toast glass" role="alert">
            <span>{message}</span>
            <button className="btn small ghost" onClick={() => store.dismissMessage()}>Dismiss</button>
          </div>
        )}
      </main>

      <nav className="tabbar" aria-label="Navigation">
        {TABS.map(({ path: p, label, Icon }) => (
          <button key={p} className="tab" aria-current={current === p ? 'page' : undefined} onClick={() => navigate(p)}>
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
            <div className="side-room" key={r.id} data-focused={!!layoutRoom && focus === layoutRoom}>
              <button className="side-room-btn" onClick={() => { navigate('/'); store.setFocusRoom(layoutRoom); }}
                aria-label={`Show ${r.name} in the model`} disabled={!layoutRoom && location.pathname === '/'}>
                <div className="side-room-name">{r.name}</div>
                <div className="side-room-meta num">
                  <span className="glow-dots" aria-hidden="true">
                    {views.slice(0, 6).map((v) => (
                      <span key={v.light.id} className="glow-dot" style={v.shown.on && v.light.reachable ? { background: v.color, boxShadow: `0 0 6px ${v.color}` } : undefined} />
                    ))}
                  </span>
                  {on.length ? `${on.length} on` : 'Off'}
                </div>
              </button>
              <button className="switch small" role="switch" aria-checked={on.length > 0} aria-label={`${r.name} ${on.length ? 'off' : 'on'}`}
                onClick={() => store.setRoomOn(r.id, on.length === 0)} />
            </div>
          );
        })}
      </div>
    </section>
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
        {mode === 'demo' ? 'Demo · simulated lights' : notLinked ? 'Not connected' : failed ? `${failed} not responding` : ago !== null && ago < 20 ? 'Live' : 'Connected'}
      </span>
      {email && <span style={{ marginLeft: 'auto', color: 'var(--text-3)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 120 }}>{email}</span>}
    </div>
  );
}
