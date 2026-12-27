import {
  AlertTriangle, ChevronDown, ExternalLink, House, Lamp, LogIn, LogOut, Move, PencilRuler, RefreshCw,
  ChevronRight, Download, KeyRound, Lightbulb, ListChecks, Mail, MailX, Plug, Trash2, Unlink, WifiOff, Sun,
} from 'lucide-react';
import { useEffect, useId, useState, type ReactNode } from 'react';
import { noteAccount } from '../../lib/account';
import { DELETE_WORDS } from '../../lib/consent';
import { polygonArea } from '../../lib/layout-edit';
import { shortMessage } from '../../providers/types';
import { matchRooms } from '../../lib/placement';
import { desktopAppName, useInstall } from '../../lib/install';
import { playSound } from '../../lib/sound';
import { checkForUpdates } from '../../lib/update';
import { APP_VERSION } from '../../lib/version';
import { describeLamp, navigate, useApp, useAppStore } from '../context';
import { useMediaQuery, WIDE_QUERY } from '../media';
import { useGlow } from '../parts/lamp';
import { LampMark, RoomWords, useRoomSum } from '../parts/room';
import { GetAppPanel } from '../GetApp';
import { LocationSettings } from '../LocationSettings';
import { PlaceFinding } from './PlaceFinding';
import { useSetup } from '../setup/Checklist';
import { OwnPlanControls } from '../import/OwnPlanControls';
import { ConfirmDialog } from './ConfirmDialog';
import { DemoAgain } from './DemoAgain';
import { useHeading } from './headings';
import { settingsPath } from './routes';
import { DaylightSettingsCard } from './Daylight';
import { SoundSettings } from './Sounds';

export type SettingsProps = { email?: string; onSignOut?: () => void; onSignIn?: () => void };
export type Tone = 'ok' | 'warn' | 'idle' | 'info';

/** A status in words. Only what still needs the owner has a dot beside it (§2 rule 3), so a dot always means the same. */
export function StatusText({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <span className="set-status" data-tone={tone}>
      {tone === 'warn' && <span className="set-status-dot" aria-hidden="true" />}
      <span>{children}</span>
    </span>
  );
}

/**
 * A problem in plain words with what to do next (§2 rules 1 and 6). Anything technical (an error code,
 * a server message) is folded away under "Details" for whoever helps.
 */
function Problem({ text, detail, tone = 'warn', role = 'alert' }: { text: ReactNode; detail?: ReactNode; tone?: 'warn' | 'info'; role?: 'alert' | 'status' }) {
  return (
    <div className={`notice ${tone} problem`} role={role}>
      <AlertTriangle size={16} />
      <div>
        <span>{text}</span>
        {detail ? (
          <details className="problem-detail">
            <summary>Details</summary>
            <span>{detail}</span>
          </details>
        ) : null}
      </div>
    </div>
  );
}

type Trouble = { text: string; detail?: string } | null;
const detailOf = (e: unknown) => (e instanceof Error && e.message ? e.message : undefined);

/** "Hue Bridge (the small white box your lights talk to)": said in full the first time. */
const BRIDGE = <>Hue Bridge <span className="set-aside">(the small white box your lights talk to)</span></>;

// ---------- My lights ----------

/**
 * What to say when the trip to Philips comes back with `?hue=error&reason=…` (docs/HUE.md). The reason
 * is Lumen's own code, so each one gets advice that can actually fix it.
 */
function hueErrorText(reason: string | null): ReactNode {
  switch (reason) {
    case 'link_button_failed':
    case 'app_key_failed':
      return (
        <>
          Philips said yes, but Lumen couldn’t find your Hue Bridge. Check these three things, then press <b>Connect my lights</b> again:
          <ol className="steps big problem-steps">
            <li><span>The Hue Bridge is plugged in and its little lights are on.</span></li>
            <li><span>Your phone or computer is online.</span></li>
            <li><span>You signed in to Philips with the <b>same account</b> you use in the <b>Hue app</b>. Open the Hue app and look under Settings, then Bridges.</span></li>
          </ol>
        </>
      );
    case 'access_denied':
      return <>You said no on the Philips page. That is fine. Press <b>Connect my lights</b> to try again, then press <b>Accept</b> on the Philips page.</>;
    case 'invalid_state':
    case 'missing_params':
      return <>That took too long, so Lumen stopped. Press <b>Connect my lights</b> again and finish the Philips page without a long break.</>;
    default:
      return <>Connecting didn’t finish. Press <b>Connect my lights</b> to try again. If it keeps happening, unplug the Hue Bridge for 10 seconds, plug it back in, wait one minute, and try once more.</>;
  }
}

/** After connecting: a way back to the list, so nobody has to find their own way. Only while there is a next step. */
function NextStep() {
  const { applies, progress, kept } = useSetup();
  if (!applies || kept.hidden || !progress.current) return null;
  return (
    <div className="set-actions">
      <button className="btn primary large" onClick={() => navigate(settingsPath('start'))}>
        Next: {progress.current.title} <ChevronRight size={18} aria-hidden="true" />
      </button>
    </div>
  );
}

type LampsRoom = { id: string; name: string; lightIds: string[] };

/** One room in a line: its lamps' signs, what they do now and one switch for all of them. A press on it opens its lamps, each with its own. */
function RoomNow({ room, open, onOpen }: { room: LampsRoom; open: boolean; onOpen: () => void }) {
  const store = useAppStore();
  const sum = useRoomSum(room.lightIds);
  const glow = useGlow();
  const id = useId(), anyOn = sum.lit.length > 0;
  return (
    <li className="lamps-now-room" data-open={open}>
      <div className="lamps-now-line">
        <button className="lamps-now-key" aria-expanded={open} aria-controls={id} onClick={onOpen}>
          <ChevronDown className="lamps-now-go" size={20} aria-hidden="true" />
          <span className="light-row-text">
            <span className="light-row-name">{room.name}</span>
            <span className="light-row-meta num"><RoomWords sum={sum} /></span>
          </span>
          <span className="lamps-now-signs">
            {sum.views.slice(0, 5).map((v) => <LampMark key={v.light.id} light={v.light} on={v.shown.on && v.light.reachable} glow={glow(v.shown)} />)}
            {sum.views.length > 5 && <span className="num">+{sum.views.length - 5}</span>}
          </span>
        </button>
        {room.id && <button className="switch" role="switch" aria-checked={anyOn} aria-label={`All lamps in ${room.name}`} style={sum.lit[0] ? glow(sum.lit[0].shown) : undefined}
          onClick={() => store.setRoomOn(room.id, !anyOn)} />}
      </div>
      <ul id={id} hidden={!open}>
        {open && sum.views.map((v) => (
          <li key={v.light.id}>
            <LampMark light={v.light} on={v.shown.on && v.light.reachable} glow={glow(v.shown)} />
            <span className="light-row-text">
              <span className="light-row-name">{v.light.name}</span>
              <span className="light-row-meta num" data-state={v.light.reachable ? v.state : 'failed'}>{describeLamp(v)}</span>
            </span>
            <button className="switch" role="switch" aria-checked={v.shown.on} aria-label={`${v.light.name}, ${room.name}`} style={glow(v.shown)}
              data-waiting={v.state === 'pending' || undefined} disabled={!v.light.reachable} onClick={() => store.toggleLight(v.light.id)} />
          </li>
        ))}
      </ul>
    </li>
  );
}

/** On a computer there is room beside the list: every room in one line, all of them on the screen at once. One is open at a time. */
function LampsNow() {
  const wide = useMediaQuery(WIDE_QUERY);
  const home = useApp((s) => s.home);
  const H = useHeading();
  const [open, setOpen] = useState<string | null>(null);
  if (!wide || !home?.lights.length) return null;
  const known = new Set(home.rooms.map((r) => r.id));
  const rooms: LampsRoom[] = [...home.rooms, { id: '', name: 'No room' }]
    .map((r) => ({ id: r.id, name: r.name, lightIds: home.lights.filter((l) => (r.id ? l.roomId === r.id : !l.roomId || !known.has(l.roomId))).map((l) => l.id) })).filter((r) => r.lightIds.length);
  return (
    <section className="lamps-now" aria-labelledby="lamps-now-h">
      <div className="lamps-now-head">
        <H className="set-sub" id="lamps-now-h">My lamps now</H>
        <button className="btn" onClick={() => navigate('/rooms')}>Brightness and colour <ChevronRight size={18} aria-hidden="true" /></button>
      </div>
      <ul className="lamps-now-rooms">
        {rooms.map((r) => <RoomNow key={r.id} room={r} open={open === r.id} onOpen={() => setOpen(open === r.id ? null : r.id)} />)}
      </ul>
    </section>
  );
}

export function LightsScreen({ onSignIn }: SettingsProps) {
  const store = useAppStore();
  const me = useApp((s) => s.me);
  const mode = useApp((s) => s.mode);
  const home = useApp((s) => s.home);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Trouble>(null);
  const [asking, setAsking] = useState(false);
  const [askError, setAskError] = useState<Trouble>(null);
  const H = useHeading();
  const params = new URLSearchParams(location.search);
  const hueResult = params.get('hue');

  // Back from Philips: the boot in main.tsx already ran on this load and saw the link. Only tidy the URL.
  // The Hue connection completed (or didn't): say so with a sound, once.
  useEffect(() => {
    if (hueResult === 'linked') { playSound('success'); history.replaceState(null, '', settingsPath('lights')); }
    if (hueResult === 'error') playSound('error');
  }, [hueResult]);

  const connect = async () => {
    setBusy(true); setError(null);
    try { location.assign(await store.provider.hueAuthorizeUrl()); }
    catch (e) { playSound('error'); setError({ text: 'Connecting didn’t start. Check that you are online, then press Connect my lights again.', detail: detailOf(e) }); setBusy(false); }
  };

  const disconnect = async () => {
    setBusy(true); setAskError(null);
    try { await store.provider.unlinkHue(); location.reload(); }
    catch (e) { playSound('error'); setAskError({ text: 'Disconnecting didn’t work. Check that you are online, then try again.', detail: detailOf(e) }); setBusy(false); }
  };

  if (mode === 'demo' && store.provider.fresh) {
    // A new person's demo: the bridge is pretend, and answers at once.
    return me?.hue.linked ? (
      <>
        <StatusText tone="ok">Your pretend lights are connected</StatusText>
        <NextStep />
      </>
    ) : (
      <>
        <StatusText tone="warn">Not connected yet</StatusText>
        <p className="set-lead">In the real app, this is where you connect your {BRIDGE}. Here the bridge is pretend.</p>
        <div className="set-actions">
          <button className="btn primary large" onClick={() => {
            (store.provider as unknown as { pretendConnect(): void }).pretendConnect();
            void store.refreshMe().then(() => playSound('success'));
          }}><ExternalLink size={18} /> Connect my lights</button>
        </div>
      </>
    );
  }

  if (mode === 'demo') {
    return (
      <>
        <StatusText tone="info">These are pretend lights, so you can try Lumen</StatusText>
        <p className="set-lead">To use your own lights, sign in first. Then you can connect your {BRIDGE}.</p>
        {onSignIn && <div className="set-actions"><button className="btn primary large" onClick={onSignIn}><LogIn size={18} /> Sign in</button></div>}
        <DemoAgain />
        <LampsNow />
      </>
    );
  }

  if (me?.hue.linked) {
    const lights = home?.lights.length ?? 0;
    const rooms = home?.rooms.length ?? 0;
    return (
      <>
        <StatusText tone="ok">Your lights are connected</StatusText>
        {lights === 0 && home && (
          <Problem tone="info" role="status"
            text="Philips knows your bridge, but it has no lights yet. In the Hue app, tap Add device, then Lights. Then press Check again."
          />
        )}
        {lights === 0 && home && (
          <div className="set-actions"><button className="btn" onClick={() => void store.refresh()}>Check again</button></div>
        )}
        <NextStep />
        <div className="set-card-inner">
          <div className="set-label">{home?.bridge?.name ?? 'Hue Bridge'}</div>
          <p className="set-help num">
            {lights} {lights === 1 ? 'light' : 'lights'} in {rooms} {rooms === 1 ? 'room' : 'rooms'}
            {me.hue.linkedAt ? ` · connected on ${new Date(me.hue.linkedAt).toLocaleDateString()}` : ''}
          </p>
        </div>
        <LampsNow />

        <H className="set-sub">Add more lights</H>
        <ol className="steps big">
          <li><span>Screw in the new bulb and switch it on.</span></li>
          <li><span>Open the <b>Hue app</b> and tap <b>Add device</b>, then <b>Lights</b>.</span></li>
          <li><span>Come back here. The new light shows up by itself.</span></li>
        </ol>

        <details className="set-more">
          <summary><ChevronDown size={18} aria-hidden="true" /> More</summary>
          <p className="set-help">Disconnecting stops Lumen from turning your lights on and off. Your lights and the Hue app keep working.</p>
          <div className="set-actions">
            <button className="btn danger" onClick={() => { setAskError(null); setAsking(true); }}><Unlink size={16} /> Disconnect my lights…</button>
          </div>
        </details>
        {error && <Problem text={error.text} detail={error.detail} />}

        {asking && (
          <ConfirmDialog
            title="Disconnect your lights?"
            confirmLabel="Yes, disconnect my lights"
            onConfirm={() => void disconnect()}
            onCancel={() => { if (!busy) setAsking(false); }}
            busy={busy}
            error={askError && <>{askError.text}{askError.detail && <details className="problem-detail"><summary>Details</summary><span>{askError.detail}</span></details>}</>}
          >
            <p>Lumen will stop turning your lights on and off, on every device. Your lights still work with their switches and the Hue app.</p>
            <p>You can connect again at any time.</p>
          </ConfirmDialog>
        )}
      </>
    );
  }

  const notReady = me ? !me.hue.clientConfigured : false;
  return (
    <>
      <StatusText tone="warn">Not connected yet</StatusText>
      <p className="set-lead">Lumen talks to your lights through your {BRIDGE}. Connect it once, then you can use your lights from anywhere.</p>
      <ol className="steps big">
        <li><span>Set up the bridge in the <b>Hue app</b> with the Philips account you will use here.</span></li>
        <li><span>Check that the Hue Bridge is plugged in and its lights are on.</span></li>
        <li><span>Press <b>Connect my lights</b>. Philips asks you to sign in and say yes.</span></li>
        <li><span>You come back here, and all your lamps show up.</span></li>
      </ol>
      {hueResult === 'error' && (
        <Problem
          text={hueErrorText(params.get('reason'))}
          detail={params.get('reason') ? `Code: ${params.get('reason')}` : undefined}
        />
      )}
      {notReady && (
        <Problem tone="info" role="status"
          text="Lumen isn’t ready to connect yet. The person who set up Lumen needs to finish one step first. Then come back here and connect."
          detail={<>For the person who set up Lumen: run <code>scripts/set-hue-client.sh</code> once.</>}
        />
      )}
      {error && <Problem text={error.text} detail={error.detail} />}
      <div className="set-actions">
        <button className="btn primary large" onClick={connect} disabled={busy || notReady}>
          <ExternalLink size={18} /> {busy ? 'Opening Philips…' : 'Connect my lights'}
        </button>
      </div>
    </>
  );
}

// ---------- My home ----------

export function HomeScreen() {
  const store = useAppStore();
  const mode = useApp((s) => s.mode);
  const home = useApp((s) => s.home);
  const layout = useApp((s) => s.layout);
  const status = useApp((s) => s.status);
  const roomMatch = home ? matchRooms(layout, home) : new Map();
  const ready = !!home && status === 'ready';
  const pick = useId();
  const H = useHeading();

  return (
    <>
      <p className="set-lead">
        {layout.placeholder
          ? 'This is a sample home, not your own yet. Draw your floor plan, then tell Lumen which room is which.'
          : 'Tell Lumen which room in your home is which room in the Hue app.'}
      </p>

      <H className="set-sub">Match the rooms</H>
      {mode === 'demo' ? (
        <>
          <p className="set-help">In the demo, the rooms are already matched.</p>
          <ul className="home-rooms">
            {layout.rooms.map((lr) => {
              const lamps = layout.fixtures.filter((f) => f.roomId === lr.id).length;
              return (
                <li key={lr.id}>
                  <span className="set-label">{lr.name}</span>
                  <span className="set-help num">{polygonArea(lr.polygon).toFixed(1)} m² · {lamps} {lamps === 1 ? 'lamp' : 'lamps'}</span>
                </li>
              );
            })}
          </ul>
        </>
      ) : !ready ? (
        <div className="set-empty">
          <p>Connect your lights first. Then you can match the rooms here.</p>
          <button className="btn primary" onClick={() => navigate(settingsPath('lights'))}><Lightbulb size={16} /> Connect my lights</button>
        </div>
      ) : !layout.rooms.length ? (
        <p className="set-help">Your floor plan has no rooms yet. Draw them first.</p>
      ) : !home!.rooms.length ? (
        <p className="set-help">The Hue app has no rooms yet. In the Hue app, make your rooms and put your lamps in them. Then come back.</p>
      ) : (
        <div className="set-picks">
          {layout.rooms.map((lr) => {
            const current = [...roomMatch].find(([, v]) => v.id === lr.id)?.[0] ?? '';
            return (
              <div className="set-pick" key={lr.id}>
                <label className="set-label" htmlFor={`${pick}-${lr.id}`}>{lr.name}</label>
                <select id={`${pick}-${lr.id}`} className="select big" value={current} aria-label={`Hue room shown as ${lr.name}`}
                  onChange={(e) => { store.linkRoom(lr.id, e.target.value || null); playSound('success'); }}>
                  <option value="">Not matched yet</option>
                  {home!.rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                </select>
              </div>
            );
          })}
        </div>
      )}

      <H className="set-sub">Change the home</H>
      <p className="set-help">Add a picture of your floor plan. Lumen draws your walls and rooms, then fills them from a few photos. You check everything first.</p>
      <OwnPlanControls store={store} />
      <div className="set-actions">
        <button className="btn large" onClick={() => navigate('/plan')}><PencilRuler size={18} /> Draw my floor plan</button>
        {home && (
          <button className="btn large" onClick={() => { store.setEditMode(true); navigate('/'); }}><Move size={18} /> Move my lamps</button>
        )}
      </div>
    </>
  );
}

// ---------- Sun and weather ----------

export function SunScreen() {
  const status = useApp((s) => s.status);
  return (
    <>
      <p className="set-lead">Lumen can light your home with the real sun and the real clouds outside. For that it needs to know where your home is, and which way is north.</p>
      {status === 'ready' || status === 'unlinked' ? <PlaceFinding /> : null}
      {status === 'ready' || status === 'unlinked' ? <LocationSettings /> : <p className="set-help">Loading…</p>}
      {status === 'ready' || status === 'unlinked' ? <DaylightSettingsCard /> : null}
    </>
  );
}

// ---------- Get the app ----------

export function AppScreen() {
  const { running } = useInstall();
  // Running as the app: nothing to get here.
  useEffect(() => {
    if (!running) return;
    history.replaceState(null, '', '/settings');
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, [running]);
  if (running) return null;
  return (
    <>
      <p className="set-lead">Put Lumen on your computer, phone or tablet. It gets its own icon and its own window, like any other app.</p>
      <GetAppPanel />
    </>
  );
}

// ---------- Me ----------

/** An account of the person's own that gets the emails: not the demo, the owner or the household (docs/SIGNUP.md "The gate"). */
export function useHasAccount(): boolean {
  return useApp((s) => s.mode !== 'demo' && s.me?.consent?.exempt === false);
}

/** Settings → Stop emails: says what happens, then asks (docs/SIGNUP.md "Stop emails"). */
export function StopEmailsScreen() {
  const store = useAppStore();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const stop = async () => {
    setBusy(true); setError(null);
    // It worked: the app goes to the tick screen, and this one is gone with it.
    try { await store.stopEmails(); }
    catch (e) { playSound('error'); setError(shortMessage(e)); setBusy(false); }
  };

  return (
    <>
      <p className="set-lead">Lumen is free because you get emails from Lumen.</p>
      <p className="set-lead">If you stop the emails, <b>Lumen stops working for you</b> until you tick the box again. Your home stays saved.</p>
      <div className="set-actions">
        <button className="btn large danger" onClick={() => { setError(null); setAsking(true); }}><MailX size={18} /> Stop emails…</button>
      </div>
      {asking && (
        <ConfirmDialog
          title="Stop the emails?" confirmLabel="Yes, stop the emails" cancelLabel="Keep the emails" busy={busy} error={error}
          onConfirm={() => void stop()} onCancel={() => { if (!busy) setAsking(false); }}
        >
          <p>Lumen will stop working for you, on every phone and computer, until you tick the box again.</p>
          <p>Your lamps still work with their switches and the Hue app.</p>
        </ConfirmDialog>
      )}
    </>
  );
}

/** Settings → Me → Delete my account: the same question as on the tick screen (docs/SIGNUP.md "Deleting my account"). */
function DeleteAccount({ onSignOut }: { onSignOut: () => void }) {
  const store = useAppStore();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const H = useHeading();
  // Left with the question open (the browser's Back): polls are heard again.
  useEffect(() => () => store.setLeaving(false), [store]);

  const remove = async () => {
    setBusy(true); setError(null);
    store.setLeaving(true);
    try {
      await store.provider.deleteAccount!();
      // What this device keeps about the home goes with it.
      noteAccount('');
      onSignOut();
    } catch (e) { playSound('error'); setError(shortMessage(e)); setBusy(false); }
  };

  const keep = () => { if (!busy) { setAsking(false); store.setLeaving(false); } };

  return (
    <section className="set-version" aria-labelledby="set-account-h">
      <H className="set-sub" id="set-account-h">My account</H>
      <div className="set-actions">
        <button className="btn danger" onClick={() => { setError(null); setAsking(true); }}><Trash2 size={16} /> Delete my account…</button>
      </div>
      {asking && (
        <ConfirmDialog
          title="Delete your account?" confirmLabel="Yes, delete my account" cancelLabel="Keep my account" busy={busy} error={error}
          onConfirm={() => void remove()} onCancel={keep}
        >
          {DELETE_WORDS}
        </ConfirmDialog>
      )}
    </section>
  );
}

export function MeScreen({ email, onSignOut, onSignIn }: SettingsProps) {
  const account = useHasAccount();
  const mode = useApp((s) => s.mode);
  const me = useApp((s) => s.me);
  const [asking, setAsking] = useState(false);
  const who = email ?? me?.user.email;

  if (mode === 'demo' || !onSignOut) {
    return (
      <>
        <StatusText tone="info">You are trying the demo. Nobody is signed in.</StatusText>
        <p className="set-lead">Sign in to use your own home and your own lights.</p>
        {onSignIn && <div className="set-actions"><button className="btn primary large" onClick={onSignIn}><LogIn size={18} /> Sign in</button></div>}
        <SoundSettings />
        <VersionInfo />
      </>
    );
  }

  return (
    <>
      <StatusText tone="ok">You are signed in</StatusText>
      <div className="set-card-inner">
        <div className="set-help">Signed in as</div>
        <div className="set-label set-email">{who ?? 'Your account'}</div>
      </div>
      <div className="set-actions">
        <button className="btn large" onClick={() => setAsking(true)}><LogOut size={18} /> Sign out…</button>
      </div>
      {asking && (
        <ConfirmDialog
          title="Sign out of Lumen?"
          confirmLabel="Yes, sign me out"
          onConfirm={() => { setAsking(false); onSignOut(); }}
          onCancel={() => setAsking(false)}
        >
          <p>You will need your email and password to come back in. Your lights and your home stay just as they are.</p>
        </ConfirmDialog>
      )}
      <SoundSettings />
      <VersionInfo />
      {account && <DeleteAccount onSignOut={onSignOut} />}
    </>
  );
}

/** Which Lumen this is: "Lumen for Mac 1.0.0" in the desktop app, and this build's stamp. */
function VersionInfo() {
  const { desktop, platform } = useInstall();
  const H = useHeading();
  return (
    <section className="set-version" aria-labelledby="set-version-h">
      <H className="set-sub" id="set-version-h">Version</H>
      {desktop && <p className="set-label" data-testid="desktop-version">{desktopAppName(desktop, platform.os)}</p>}
      <p className="set-help num" data-testid="app-version">This version: {APP_VERSION}</p>
    </section>
  );
}

// ---------- Help ----------

type Topic = { q: string; a: string; Icon: typeof Lamp; button?: { label: string; go: () => void } };

export function HelpScreen() {
  const store = useAppStore();
  const { installed } = useInstall();
  const H = useHeading();
  // In the order a new person meets them: the invite, then each step of Getting started, then when things go wrong.
  const topics: Topic[] = [
    {
      q: '1. I got an email from Lumen. What now?', Icon: Mail,
      a: 'Open the email and press Open Lumen. Type the password from the email. Copy it, so every letter and dash is right. Then make your own password and press Save and start.',
    },
    {
      q: 'The password in my email stopped working', Icon: KeyRound,
      a: 'The first password lasts 7 days. Ask the person who invited you to open Settings, then People, tap your name and press Send invite again. A new email comes. If you made your own password and forgot it, press Forgot password on the sign-in page.',
    },
    {
      q: '2. Put Lumen on my phone or computer', Icon: Download,
      a: installed ? 'Lumen is already on this device. Open it from your desktop or Home Screen.' : 'Lumen can live on your phone or computer like any other app. It is quicker, and it has its own icon.',
      button: installed ? undefined : { label: 'Get the app', go: () => navigate(settingsPath('app')) },
    },
    {
      q: '3. Connect my lights', Icon: Plug,
      a: 'Plug in the Hue Bridge, the small white box. Press Connect my lights, sign in to Philips with the account from your Hue app, and press Accept. If it says it could not find your bridge, check the bridge has power and you used the same Philips account as in the Hue app.',
      button: { label: 'Open My lights', go: () => navigate(settingsPath('lights')) },
    },
    {
      q: '4. Say where my home is', Icon: Sun,
      a: 'Type your street or town, then turn the compass until the arrow points to the real north. Now the sun in the picture shines from the right side.',
      button: { label: 'Open Sun and weather', go: () => navigate(settingsPath('sun')) },
    },
    {
      q: '5. Draw my floor plan', Icon: PencilRuler,
      a: 'Open the Plan. Tap Room, then tap the corners of your room, one by one. Or take photos of your rooms, and Lumen draws the plan for you.',
      button: { label: 'Open the Plan', go: () => navigate('/plan') },
    },
    {
      q: '6. Put my lamps in their rooms', Icon: House,
      a: 'Open the Plan and tap Arrange. Drag each lamp to the spot where it really hangs or stands. To add a lamp that is missing, tap Lamp at the top, then tap the spot.',
      button: { label: 'Open the Plan', go: () => navigate('/plan') },
    },
    {
      q: '7. Try a scene', Icon: Lightbulb,
      a: 'Open Scenes and tap one. All the lamps change together. You can make your own scenes there too.',
      button: { label: 'Open Scenes', go: () => navigate('/scenes') },
    },
    {
      q: 'Show me my steps again', Icon: ListChecks,
      a: 'Getting started lists every step, ticks the ones that are done, and shows the one you are on.',
      button: { label: 'Open Getting started', go: () => navigate(settingsPath('start')) },
    },
    {
      q: 'I see a home that is not mine', Icon: House,
      a: 'Look at Me to see who is signed in. If that email is not yours, sign out and sign in with your own. If it is yours, the home you see is only an example. Draw your own in step 5, and it replaces the example.',
      button: { label: 'Open Me', go: () => navigate(settingsPath('me')) },
    },
    {
      q: 'A lamp doesn’t turn on', Icon: Lamp,
      a: 'Check that the lamp’s wall switch is on. Wait 10 seconds and try again. If it still doesn’t work, try it in the Hue app.',
      button: { label: 'See all my lamps', go: () => navigate('/rooms') },
    },
    {
      q: 'How do I add a new bulb?', Icon: Lightbulb,
      a: 'Screw in the bulb and switch it on. In the Hue app, tap Add device, then Lights. It shows up in Lumen by itself.',
      button: { label: 'Open My lights', go: () => navigate(settingsPath('lights')) },
    },
    {
      q: 'I’m offline', Icon: WifiOff,
      a: 'Lumen needs the internet to reach your lights. Check your Wi-Fi. When you are back online, Lumen catches up by itself.',
      button: { label: 'Check again', go: () => void store.refresh() },
    },
  ];
  return (
    <div className="help-list">
      {topics.map(({ q, a, Icon, button }) => (
        <section className="panel help-card" key={q} aria-label={q}>
          <H className="help-q"><Icon size={20} aria-hidden="true" /> {q}</H>
          <p className="help-a">{a}</p>
          {button && <button className="btn" onClick={button.go}>{button.label === 'Check again' && <RefreshCw size={16} />}{button.label}</button>}
        </section>
      ))}
      <CheckUpdates />
    </div>
  );
}

/** Help → Check for updates: "You have the newest version", or the new-version pop-up. */
function CheckUpdates() {
  const H = useHeading();
  const [state, setState] = useState<'idle' | 'busy' | 'latest' | 'available' | 'failed'>('idle');
  const run = async () => {
    setState('busy');
    const r = await checkForUpdates();
    setState(r);
    if (r === 'latest') playSound('success');
    else if (r === 'failed') playSound('error');
  };
  const q = 'Is Lumen up to date?';
  return (
    <section className="panel help-card" aria-label={q}>
      <H className="help-q"><RefreshCw size={20} aria-hidden="true" /> {q}</H>
      <p className="help-a">Lumen gets new versions by itself. You can also check now.</p>
      <button className="btn" onClick={() => void run()} disabled={state === 'busy'}>
        <RefreshCw size={16} aria-hidden="true" /> {state === 'busy' ? 'Checking…' : 'Check for updates'}
      </button>
      <p className="help-a" role="status" data-testid="update-check">
        {state === 'latest' ? 'You have the newest version.'
          : state === 'available' ? 'A new version is ready. Press Update now.'
          : state === 'failed' ? "Couldn't check right now. Are you online? Try again later." : ''}
      </p>
    </section>
  );
}
