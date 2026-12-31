import { ArrowLeft, Building2, ChevronRight, CircleHelp, Download, Eclipse, HeartHandshake, House, Lightbulb, ListChecks, MailX, PencilRuler, Sun, ToggleRight, UserRound, Users, type LucideIcon } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { buildingStatus } from '../../lib/building';
import { putOnLine, useInstall } from '../../lib/install';
import { areaName } from '../../lib/places';
import type { Site } from '../../../../shared/contract';
import { navigate, useApp } from '../context';
import { PHONE_QUERY, SPLIT_QUERY, useMediaQuery } from '../media';
import { AppScreen, DayScreen, HelpScreen, HomeScreen, LightsScreen, MeScreen, StatusText, StopEmailsScreen, SunScreen, useHasAccount, type SettingsProps, type Tone } from './Screens';
import { DevicesScreen } from '../devices/DevicesScreen';
import { BuildingScreen } from './BuildingScreen';
import { CreditsScreen } from './Credits';
import { PeopleScreen } from './People';
import { SetupScreen, useSetup } from '../setup/Checklist';
import { SubHeadingLevel } from './headings';
import { SETTINGS, screenLabel, settingsPath, visibleScreens, type ScreenId } from './routes';

const ICON: Record<ScreenId, LucideIcon> = {
  start: ListChecks, lights: Lightbulb, devices: ToggleRight, home: House, sun: Sun, day: Eclipse, building: Building2, app: Download, people: Users, me: UserRound, emails: MailX, help: CircleHelp, credits: HeartHandshake,
};

/** With room for both: the list on the left, the chosen screen on the right. */
const useWide = () => useMediaQuery(SPLIT_QUERY);

/**
 * "Stockholm area · all set" (§2 list). North 0 is also the starting value, so it is only "set" once
 * it has been turned, or the owner confirmed it on the compass (`confirmed`, kept per home on this
 * device); until then the row says so in amber, because a wrong north puts the sun on the wrong side.
 */
export function sunStatus(site: Site | undefined | null, confirmed = false): { tone: Tone; text: string } {
  if (!site) return { tone: 'warn', text: 'Not set up yet' };
  const where = areaName(site.lat, site.lon) ?? 'Home place saved';
  return site.northDeg || confirmed ? { tone: 'ok', text: `${where} · all set` } : { tone: 'warn', text: `${where} · turn the compass` };
}

/** Each row's one-line status, in words and colour. */
function useStatuses(setup: ReturnType<typeof useSetup>, email?: string): Record<ScreenId, { tone: Tone; text: string }> {
  const mode = useApp((s) => s.mode);
  const me = useApp((s) => s.me);
  const home = useApp((s) => s.home);
  const layout = useApp((s) => s.layout);
  const northConfirmed = useApp((s) => s.northConfirmed);
  const { platform, downloaded } = useInstall();
  const lights = home?.lights.length ?? 0;
  const rooms = layout.rooms.length;
  return {
    // Only the lights are needed (docs/GETTING-STARTED.md), so only they are spoken of.
    start: setup.steps.some((x) => x.id === 'hue' && x.done) ? { tone: 'ok', text: 'Your lamps work' } : { tone: 'warn', text: 'Connect your lights' },
    lights: mode === 'demo' ? { tone: 'info', text: 'Pretend lights (demo)' }
      : me?.hue.linked ? { tone: 'ok', text: `Connected · ${lights} ${lights === 1 ? 'light' : 'lights'}` }
      : { tone: 'warn', text: 'Not connected yet. Open to connect' },
    devices: { tone: 'info', text: 'Switches, sensors and lamps' },
    home: { tone: 'info', text: `${rooms} ${rooms === 1 ? 'room' : 'rooms'}` },
    sun: sunStatus(layout.site, northConfirmed),
    day: { tone: 'info', text: 'Your light, hour by hour' },
    building: layout.building ? { tone: 'ok', text: buildingStatus(layout.building) } : { tone: 'warn', text: 'Not chosen yet' },
    app: downloaded ? { tone: 'ok', text: 'On this computer' } : { tone: 'info', text: putOnLine(platform) },
    people: { tone: 'info', text: 'Who can use Lumen' },
    me: mode === 'demo' ? { tone: 'info', text: 'Demo · not signed in' } : { tone: 'info', text: email ?? me?.user.email ?? 'Signed in' },
    emails: { tone: 'info', text: 'You get Lumen’s emails' },
    help: { tone: 'info', text: 'Something not working?' },
    credits: { tone: 'info', text: 'Who made the pieces' },
  };
}

/**
 * Settings (docs/INSTALL-AND-SETTINGS.md §2): a list of big rows, each opening one screen.
 * Phone and upright tablet: list → screen → back. Wider: the list stays on the left, the screen shows on the right.
 * A phone's bar has no Plan: the first row, Draw my home, opens it.
 */
export function SettingsPage({ screen: asked, ...props }: SettingsProps & { screen: ScreenId | null }) {
  // People is the owner's (and the demo's): anyone else who types its address sees the list.
  const owner = useApp((s) => s.mode === 'demo' || s.me?.user.owner === true);
  const setup = useSetup();
  const mails = useHasAccount();
  const screen = (asked === 'people' && !owner) || (asked === 'start' && !setup.applies) || (asked === 'emails' && !mails) ? null : asked;
  const wide = useWide();
  const phone = useMediaQuery(PHONE_QUERY);
  const { installed } = useInstall();
  const mode = useApp((s) => s.mode);
  const statuses = useStatuses(setup, props.email);
  const rows = visibleScreens(installed, owner, setup.applies, mails);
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
  // A person whose bridge isn't connected yet starts at Getting started; everyone else at My lights.
  const notConnected = setup.applies && setup.steps.find((x) => x.id === 'hue')?.done === false;
  const first = notConnected ? 'start' : rows.find((id) => id !== 'start') ?? null;
  const shown: ScreenId | null = screen ?? (wide ? first : null);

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
        <div className="settings-split" data-open={open} data-split={wide || undefined}>
          {(wide || !open) && (
            <nav aria-label="Settings">
              <ul className="set-list" ref={list}>
                {phone && (
                  <li>
                    <button className="set-row-btn" onClick={() => navigate('/plan')}>
                      <span className="set-row-icon" data-screen="draw"><PencilRuler size={22} aria-hidden="true" /></span>
                      <span className="set-row-text">
                        <span className="set-row-name">Draw my home</span>
                        <StatusText tone="info">Walls, rooms and lamps</StatusText>
                      </span>
                      <ChevronRight className="set-row-go" size={20} aria-hidden="true" />
                    </button>
                  </li>
                )}
                {rows.map((id) => {
                  const Icon = ICON[id];
                  const s = statuses[id];
                  return (
                    <li key={id}>
                      <button className="set-row-btn" data-screen={id} aria-current={shown === id ? 'page' : undefined}
                        onClick={() => navigate(settingsPath(id))}>
                        <span className="set-row-icon" data-screen={id}><Icon size={22} aria-hidden="true" /></span>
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
              ) : null}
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
    case 'start': return <SetupScreen />;
    case 'lights': return <LightsScreen {...props} />;
    case 'devices': return <DevicesScreen />;
    case 'home': return <HomeScreen />;
    case 'sun': return <SunScreen />;
    case 'day': return <DayScreen />;
    case 'building': return <BuildingScreen />;
    case 'app': return <AppScreen />;
    case 'people': return <PeopleScreen />;
    case 'me': return <MeScreen {...props} />;
    case 'emails': return <StopEmailsScreen />;
    case 'help': return <HelpScreen />;
    case 'credits': return <CreditsScreen />;
  }
}

