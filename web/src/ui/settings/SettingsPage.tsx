import { ArrowLeft, Building2, ChevronRight, CircleHelp, Download, House, Lightbulb, Sun, UserRound, type LucideIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { buildingStatus } from '../../lib/building';
import { putOnLine, useInstall } from '../../lib/install';
import { areaName } from '../../lib/places';
import type { Site } from '../../../../shared/contract';
import { navigate, useApp } from '../context';
import { AppScreen, HelpScreen, HomeScreen, LightsScreen, MeScreen, StatusText, SunScreen, type SettingsProps, type Tone } from './Screens';
import { BuildingScreen } from './BuildingScreen';
import { SubHeadingLevel } from './headings';
import { SETTINGS, screenLabel, settingsPath, visibleScreens, type ScreenId } from './routes';

const ICON: Record<ScreenId, LucideIcon> = {
  lights: Lightbulb, home: House, sun: Sun, building: Building2, app: Download, me: UserRound, help: CircleHelp,
};

/** Desktop (the sidebar's breakpoint): the list on the left, the chosen screen on the right. */
const WIDE = '(min-width: 768px)';
function useWide(): boolean {
  const query = () => (typeof matchMedia === 'function' ? !!matchMedia(WIDE)?.matches : false);
  const [wide, setWide] = useState(query);
  useEffect(() => {
    if (typeof matchMedia !== 'function') return;
    const mq = matchMedia(WIDE);
    if (!mq?.addEventListener) return;
    const on = () => setWide(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return wide;
}

/**
 * "Stockholm area · north set" (§2 list). North 0 is also the starting value, so it is only "set" once
 * it has been turned, or the owner confirmed it on the compass (`confirmed`, kept per home on this
 * device); until then the row says so in amber, because a wrong north puts the sun on the wrong side.
 */
export function sunStatus(site: Site | undefined | null, confirmed = false): { tone: Tone; text: string } {
  if (!site) return { tone: 'warn', text: 'Not set up yet' };
  const where = areaName(site.lat, site.lon) ?? 'Home place saved';
  return site.northDeg || confirmed ? { tone: 'ok', text: `${where} · north set` } : { tone: 'warn', text: `${where} · north not set yet` };
}

/** Each row's one-line status, in words and colour. */
function useStatuses(email?: string): Record<ScreenId, { tone: Tone; text: string }> {
  const mode = useApp((s) => s.mode);
  const me = useApp((s) => s.me);
  const home = useApp((s) => s.home);
  const layout = useApp((s) => s.layout);
  const northConfirmed = useApp((s) => s.northConfirmed);
  const { platform, downloaded } = useInstall();
  const lights = home?.lights.length ?? 0;
  const rooms = layout.rooms.length;
  return {
    lights: mode === 'demo' ? { tone: 'info', text: 'Pretend lights (demo)' }
      : me?.hue.linked ? { tone: 'ok', text: `Connected · ${lights} ${lights === 1 ? 'light' : 'lights'}` }
      : { tone: 'warn', text: 'Not connected yet — tap to connect' },
    home: { tone: 'info', text: `${rooms} ${rooms === 1 ? 'room' : 'rooms'}` },
    sun: sunStatus(layout.site, northConfirmed),
    building: layout.building ? { tone: 'ok', text: buildingStatus(layout.building) } : { tone: 'warn', text: 'Not chosen yet' },
    app: downloaded ? { tone: 'ok', text: 'On this computer' } : { tone: 'info', text: putOnLine(platform) },
    me: mode === 'demo' ? { tone: 'info', text: 'Demo · not signed in' } : { tone: 'info', text: email ?? me?.user.email ?? 'Signed in' },
    help: { tone: 'info', text: 'Something not working?' },
  };
}

/**
 * Settings (docs/INSTALL-AND-SETTINGS.md §2): a list of big rows, each opening one screen.
 * Phone: list → screen → back. Desktop: the list stays on the left, the screen shows on the right.
 */
export function SettingsPage({ screen, ...props }: SettingsProps & { screen: ScreenId | null }) {
  const wide = useWide();
  const { installed } = useInstall();
  const mode = useApp((s) => s.mode);
  const statuses = useStatuses(props.email);
  const rows = visibleScreens(installed);
  const heading = useRef<HTMLHeadingElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const last = useRef<ScreenId | null>(screen);

  // Keyboard and screen-reader users land where they went: on the screen's title, or back on its row.
  useEffect(() => {
    const was = last.current;
    last.current = screen;
    if (was === screen) return;
    if (screen) heading.current?.focus();
    else if (was) list.current?.querySelector<HTMLButtonElement>(`[data-screen="${was}"]`)?.focus();
  }, [screen]);

  const Title = wide ? 'h2' : 'h1';
  const open = screen !== null;
  // Desktop never shows an empty panel: with no row chosen, the first row (My lights) is open.
  const shown: ScreenId | null = screen ?? (wide ? rows[0] ?? null : null);

  return (
    <div className="page settings-page">
      <div className="page-inner">
        {(wide || !open) && (
          <header className="page-head">
            <div>
              <h1 className="page-title">Settings</h1>
              <p className="page-sub">{mode === 'demo' ? 'You are trying the demo home.' : 'Pick what you want to change.'}</p>
            </div>
          </header>
        )}
        <div className="settings-split" data-open={open}>
          {(wide || !open) && (
            <nav aria-label="Settings">
              <ul className="set-list" ref={list}>
                {rows.map((id) => {
                  const Icon = ICON[id];
                  const s = statuses[id];
                  return (
                    <li key={id}>
                      <button className="set-row-btn" data-screen={id} aria-current={shown === id ? 'page' : undefined}
                        onClick={() => navigate(settingsPath(id))}>
                        <span className="set-row-icon" data-screen={id}><Icon size={22} strokeWidth={1.8} aria-hidden="true" /></span>
                        <span className="set-row-text">
                          <span className="set-row-name">{screenLabel(id)}</span>
                          <StatusText tone={s.tone}>{s.text}</StatusText>
                        </span>
                        <ChevronRight className="set-row-go" size={20} aria-hidden="true" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </nav>
          )}
          {shown ? (
            <section className="set-screen" aria-labelledby="set-screen-h" data-screen={shown}>
              {open ? (
                <button className="btn ghost set-back" aria-label="Back to Settings" onClick={() => navigate(SETTINGS)}>
                  <ArrowLeft size={20} /> Settings
                </button>
              ) : wide && (
                // Desktop keeps the Back slot even with nothing to go back to, so the title sits at the
                // same y whether the screen opened by default or by a click (docs/drawings/settings.html M1).
                <span className="set-back-slot" aria-hidden="true" />
              )}
              <Title className="set-screen-title" id="set-screen-h" tabIndex={-1} ref={heading}>{screenLabel(shown)}</Title>
              <SubHeadingLevel value={wide ? 3 : 2}>
                <Screen id={shown} {...props} />
              </SubHeadingLevel>
            </section>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function Screen({ id, ...props }: SettingsProps & { id: ScreenId }) {
  switch (id) {
    case 'lights': return <LightsScreen {...props} />;
    case 'home': return <HomeScreen />;
    case 'sun': return <SunScreen />;
    case 'building': return <BuildingScreen />;
    case 'app': return <AppScreen />;
    case 'me': return <MeScreen {...props} />;
    case 'help': return <HelpScreen />;
  }
}

