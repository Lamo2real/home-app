import { CircleCheck, Download } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { dialogOpenNow, mayInterrupt, planGestureActive, typingNow, useClear, useQuestionUp, useWalkingNow, walkingNow } from '../lib/activity';
import { DOWNLOADS, buttonText, desktopOf, useRelease, type DesktopOS } from '../lib/downloads';
import { OS_THING, clearJustInstalled, markDownloaded, useInstall } from '../lib/install';
import { NUDGE_KEY, dismissNudge, nudgesDisabled, offerWanted, readNudge, welcomeWanted } from '../lib/nudge';
import { playSound } from '../lib/sound';
import { readItem, sessionStore, writeItem } from '../lib/storage';
import { useUpdate } from '../lib/update';
import { navigate, useApp } from './context';
import type { MenuRow } from './home/CalmBar';
import { firstOpenSteps, menuSteps, Steps, stepsFor } from './GetApp';
import { PhoneGuide } from './PhoneGuide';

/** Nudges off with ?nonudge=1, and under test automation unless the test asks with ?nudge=1. */
function useNudgesDisabled(): boolean {
  const [off] = useState(() => nudgesDisabled(
    location.search,
    !!navigator.webdriver,
    sessionStore(),
  ));
  return off;
}

const PHONE_OS = ['iphone', 'ipad', 'android'];

/**
 * The welcome card (docs/INSTALL-AND-SETTINGS.md §3): over the 3D view after the home has loaded, never
 * on top of a dialog or a Plan gesture. Not now brings it back no sooner than 3 days later, 3 times at most.
 */
export function WelcomeCard({ visible }: { visible: boolean }) {
  const install = useInstall();
  const { platform, canPrompt, prompt } = install;
  const status = useApp((s) => s.status);
  const update = useUpdate();
  const disabled = useNudgesDisabled();
  const [nudge, setNudge] = useState(() => readNudge(readItem(NUDGE_KEY)));
  const [opened] = useState(() => Date.now());
  const [shown, setShown] = useState(false);
  const [closed, setClosed] = useState(false);
  const [how, setHow] = useState(false);
  const walking = useWalkingNow(), asked = useQuestionUp();

  const homeLoaded = status === 'ready' || status === 'unlinked';
  const wanted = visible && !closed && homeLoaded && !update.available && welcomeWanted(install, nudge, opened, disabled);
  const check = useCallback(() => mayInterrupt({
    signingIn: false, homeLoaded: true, planGesture: planGestureActive(), savePending: false, dialogOpen: dialogOpenNow(),
    typing: typingNow(), walking: walkingNow(),
  }), []);
  const clear = useClear(check, wanted && !shown);
  useEffect(() => { if (clear && wanted) setShown(true); }, [clear, wanted]);

  // Once on screen it stays until put away; installing removes it for good. It steps aside while the
  // update pop-up is up (same corner), and comes back once that is answered. It also steps aside while
  // the owner walks inside a room, and comes back when they leave.
  if (!shown || closed || !visible || walking || asked || update.available || !offerWanted(install)) return null;

  const notNow = () => {
    const next = dismissNudge(nudge, Date.now());
    writeItem(NUDGE_KEY, JSON.stringify(next));
    setNudge(next);
    setClosed(true);
  };

  const desk = desktopOf(platform.os);
  const thing = platform.os === 'unknown' ? 'device' : OS_THING[platform.os];
  const phone = PHONE_OS.includes(platform.os);
  const steps = desk ? firstOpenSteps(desk) : platform.canInstall === 'steps' ? stepsFor(platform) : menuSteps(platform);

  return (
    <section className="welcome glass" role="region" aria-labelledby="welcome-h" data-testid="welcome" data-phone={phone || undefined}>
      <h2 className="welcome-title" id="welcome-h">Put Lumen on this {thing}</h2>
      {!(phone && how) && <p className="welcome-text">It opens like a real app, full screen, with its own icon.</p>}
      {how && <div className="welcome-steps">{phone ? <PhoneGuide platform={platform} /> : <Steps steps={steps} />}</div>}
      <div className="welcome-actions">
        {desk ? (
          <WelcomeDownload os={desk} onDone={() => setHow(true)} />
        ) : canPrompt ? (
          <button className="btn primary large welcome-go" onClick={() => { void prompt(); }}>
            <Download size={18} aria-hidden="true" /> Install Lumen
          </button>
        ) : !how ? (
          <button className="btn primary large welcome-go" onClick={() => setHow(true)}>Show me how</button>
        ) : null}
        <button className="btn ghost welcome-later" onClick={notNow}>{how && install.downloaded ? 'Close' : 'Not now'}</button>
      </div>
    </section>
  );
}

/**
 * The card's download button. It asks whether the release exists only once the card is up; until it
 * does, the button goes to Get the app, which says the download is being prepared.
 */
function WelcomeDownload({ os, onDone }: { os: DesktopOS; onDone: () => void }) {
  const release = useRelease();
  const d = DOWNLOADS[os].main;
  if (release === 'missing') {
    return (
      <button className="btn primary large welcome-go" onClick={() => navigate('/get-app')}>
        <Download size={18} aria-hidden="true" /> Get the app
      </button>
    );
  }
  return (
    <a className="btn primary large welcome-go" href={d.url} download={d.file} aria-disabled={release === 'checking' || undefined}
      onClick={(e) => {
        if (release === 'checking') { e.preventDefault(); return; }
        markDownloaded(os); playSound('success'); onDone();
      }}>
      <Download size={18} aria-hidden="true" /> {buttonText(d)}
    </a>
  );
}

/** The phone's "Get the app" chip in the Home top bar, next to the bridge chip. Hidden once installed. */
export function GetAppChip() {
  const install = useInstall();
  const disabled = useNudgesDisabled();
  if (disabled || !offerWanted(install)) return null;
  return (
    <button className="chip glass getapp-chip" onClick={() => navigate('/get-app')}>
      <Download size={16} strokeWidth={1.8} aria-hidden="true" /><span className="chip-text">Get the app</span>
    </button>
  );
}

/** The same on a phone held upright: a row under More, so nothing more stands on Home (ui/home/CalmBar.tsx). */
export function GetAppRow({ row }: { row: MenuRow }) {
  const install = useInstall();
  const disabled = useNudgesDisabled();
  if (disabled || !offerWanted(install)) return null;
  return row(Download, 'Get the app', 'Put Lumen on this phone', 'Get the app', () => navigate('/get-app'));
}

/** After a successful install: "Lumen is installed. Open it from your Home Screen." (the sound already played). */
export function InstallDone() {
  const { justInstalled, platform } = useInstall();
  useEffect(() => {
    if (!justInstalled) return;
    const t = setTimeout(clearJustInstalled, 6000);
    return () => clearTimeout(t);
  }, [justInstalled]);
  if (!justInstalled) return null;
  const where = PHONE_OS.includes(platform.os) ? 'Home Screen' : 'desktop';
  return (
    <div className="toast glass install-done" role="status">
      <CircleCheck size={18} aria-hidden="true" /> <span>Lumen is installed. Open it from your {where}.</span>
    </div>
  );
}
