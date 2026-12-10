import {
  ArrowLeft, Check, CircleCheck, Copy, Download, Ellipsis, EllipsisVertical, Laptop, LaptopMinimal, Menu, Monitor,
  MonitorDown, Share, Smartphone, SquarePlus, SquareTerminal, TabletSmartphone, type LucideIcon,
} from 'lucide-react';
import { useEffect, useId, useState, type ReactNode } from 'react';
import {
  BROWSER_NAME, DEVICE_NAME, DEVICE_THING, DEVICES, OS_THING, deviceLine, deviceOf, useInstall,
  type Browser, type DeviceKind, type OS, type Platform,
} from '../lib/install';
import { navigate } from './context';
import { useHeading } from './settings/headings';

const DEVICE_ICON: Record<DeviceKind, LucideIcon> = {
  windows: Monitor, mac: Laptop, linux: SquareTerminal, ios: Smartphone, android: TabletSmartphone, chromeos: LaptopMinimal,
};

/** Where an installed Lumen lives on each device. */
const OPEN_FROM: Record<OS, string> = {
  windows: 'your desktop or the Start menu',
  mac: 'the Dock or Launchpad',
  linux: 'your app launcher',
  chromeos: 'the launcher',
  iphone: 'your Home Screen',
  ipad: 'your Home Screen',
  android: 'your Home screen',
  unknown: 'your desktop',
};

// ---------- the page ----------

/** /get-app. Running as the installed app, there is nothing to get: go to Settings. */
export function GetAppPage() {
  const { running } = useInstall();
  useEffect(() => {
    if (!running) return;
    history.replaceState(null, '', '/settings');
    window.dispatchEvent(new PopStateEvent('popstate'));
  }, [running]);
  if (running) return null;
  return (
    <div className="page">
      <div className="page-inner">
        <button className="btn ghost getapp-back" onClick={() => navigate('/settings')}>
          <ArrowLeft size={18} /> Settings
        </button>
        <header className="page-head">
          <div>
            <h1 className="page-title">Get the app</h1>
            <p className="page-sub">Put Lumen on your computer, phone or tablet. It gets its own icon and its own window.</p>
          </div>
        </header>
        <GetAppPanel />
      </div>
    </div>
  );
}

// ---------- the content (also shown in Settings → Get the app) ----------

export function GetAppPanel() {
  const install = useInstall();
  const { platform } = install;
  const here = deviceOf(platform.os);
  const [open, setOpen] = useState<DeviceKind | null>(null);
  const panelId = useId();
  const H = useHeading();

  return (
    <div className="getapp">
      <section className="panel getapp-this" aria-labelledby="getapp-this-h" data-testid="getapp-this">
        <div className="getapp-this-head">
          <div>
            <H className="getapp-kicker" id="getapp-this-h">This device</H>
            <p className="getapp-device">{deviceLine(platform)}</p>
          </div>
          <span className="getapp-badge"><Check size={14} strokeWidth={2.4} /> You're on this one</span>
        </div>
        <ThisDevice />
      </section>

      <section className="getapp-others" aria-labelledby="getapp-other-h">
        <H className="section-title" id="getapp-other-h">Other devices</H>
        <p className="section-sub">Pick one to see how to put Lumen on it. Good for a second computer, or to help someone else.</p>
        <div className="getapp-tiles">
          {DEVICES.map((d) => {
            const Icon = DEVICE_ICON[d];
            return (
              <button key={d} className="getapp-tile" data-device={d} data-current={d === here || undefined}
                aria-expanded={open === d} aria-controls={panelId} onClick={() => setOpen(open === d ? null : d)}>
                <Icon size={26} strokeWidth={1.6} aria-hidden="true" />
                <span className="getapp-tile-name">{DEVICE_NAME[d]}</span>
                {d === here && <span className="getapp-tile-mark">This one</span>}
              </button>
            );
          })}
        </div>
        <div id={panelId}>
          {open && <OtherDevice device={open} />}
        </div>
      </section>
    </div>
  );
}

function ThisDevice() {
  const { installed, running, platform, canPrompt, dismissed, prompt } = useInstall();

  if (running) {
    return <p className="getapp-done"><CircleCheck size={20} /> You're using the Lumen app right now.</p>;
  }
  if (installed) {
    return (
      <p className="getapp-done" role="status">
        <CircleCheck size={20} />
        <span>Lumen is on this {OS_THING[platform.os]}. Open it from {OPEN_FROM[platform.os]}.</span>
      </p>
    );
  }

  if (platform.canInstall === 'prompt') {
    // No install dialog from the browser (yet): the menu steps for this browser.
    if (!canPrompt && !dismissed) {
      const steps = menuSteps(platform);
      return (
        <>
          <p className="getapp-lead">{BROWSER_NAME[platform.browser]} can put Lumen on this {OS_THING[platform.os]} as an app. It takes {steps.length} steps:</p>
          <Steps steps={steps} />
        </>
      );
    }
    return (
      <>
        <p className="getapp-lead">One click. Lumen gets its own icon{platform.os === 'windows' ? ' on your desktop' : ''} and its own window.</p>
        <button className="btn primary large getapp-install" onClick={() => { void prompt(); }}>
          <Download size={18} /> Install Lumen
        </button>
        {dismissed && (
          <div className="getapp-fallback">
            <p className="getapp-lead">Changed your mind? Click the button again, or do it from the menu:</p>
            <Steps steps={menuSteps(platform)} />
          </div>
        )}
      </>
    );
  }

  if (platform.canInstall === 'steps') {
    const steps = stepsFor(platform);
    return (
      <>
        <p className="getapp-lead">It takes {steps.length} steps. Follow the pictures:</p>
        <Steps steps={steps} />
      </>
    );
  }

  return <Unsupported platform={platform} />;
}

function Unsupported({ platform }: { platform: Platform }) {
  // Never send someone back to the browser they are already in: that is a circle.
  if (platform.browser === 'safari') {
    return (
      <>
        <p className="getapp-lead">
          <strong>This Safari is too old to add apps to the Dock.</strong> Copy the link, then open it in <B>Chrome</B>.
          Or update your Mac (Apple menu, then <B>System Settings</B>, then <B>Software Update</B>), and come back to this page.
        </p>
        <CopyLink />
      </>
    );
  }
  const instead = platform.os === 'mac' ? 'Safari or Chrome' : 'Chrome or Edge';
  const what = platform.browser === 'firefox'
    ? "Firefox can't put apps on your computer."
    : `${platform.browser === 'other' ? 'This browser' : BROWSER_NAME[platform.browser]} can't put Lumen on this device as an app.`;
  return (
    <>
      <p className="getapp-lead"><strong>{what}</strong> Copy the link, then open it in {instead}. Then come back to this page.</p>
      <CopyLink />
    </>
  );
}

function OtherDevice({ device }: { device: DeviceKind }) {
  const sample = SAMPLE[device];
  const H = useHeading(1);
  return (
    <div className="panel getapp-other" data-testid={`getapp-steps-${device}`}>
      <H className="getapp-other-title">On {/^[aeiou]/i.test(DEVICE_THING[device]) ? 'an' : 'a'} {DEVICE_THING[device]}</H>
      <p className="getapp-lead">Open this link on the {DEVICE_THING[device]} in {OPEN_IN[device]}:</p>
      <CopyLink />
      <Steps steps={sample.canInstall === 'prompt' ? menuSteps(sample) : stepsFor(sample)} />
    </div>
  );
}

const OPEN_IN: Record<DeviceKind, string> = {
  windows: 'Edge or Chrome', mac: 'Safari', linux: 'Chrome', ios: 'Safari', android: 'Chrome', chromeos: 'Chrome',
};

/** The usual browser on each device, for the Other devices steps. */
const SAMPLE: Record<DeviceKind, Platform> = {
  windows: { os: 'windows', browser: 'edge', canInstall: 'prompt' },
  mac: { os: 'mac', browser: 'safari', canInstall: 'steps' },
  linux: { os: 'linux', browser: 'chrome', canInstall: 'prompt' },
  ios: { os: 'iphone', browser: 'safari', canInstall: 'steps' },
  android: { os: 'android', browser: 'chrome', canInstall: 'prompt' },
  chromeos: { os: 'chromeos', browser: 'chrome', canInstall: 'prompt' },
};

function CopyLink() {
  const url = typeof location === 'undefined' ? '' : location.origin;
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null);
  const copy = async () => {
    try { await navigator.clipboard.writeText(url); setCopied('yes'); }
    catch { setCopied('no'); }
    setTimeout(() => setCopied(null), 2500);
  };
  return (
    <div className="getapp-link">
      <input className="input" readOnly value={url} aria-label="Link to Lumen" onFocus={(e) => e.currentTarget.select()} />
      <button className="btn" onClick={() => { void copy(); }}>
        {copied === 'yes' ? <Check size={16} /> : <Copy size={16} />}
        {copied === 'yes' ? 'Copied' : 'Copy link'}
      </button>
      <span className="sr-only" role="status">{copied === 'yes' ? 'Link copied' : copied === 'no' ? "Couldn't copy. Select the link and copy it." : ''}</span>
      {copied === 'no' && <p className="getapp-hint">Couldn't copy. Tap the link, then copy it.</p>}
    </div>
  );
}

// ---------- picture steps ----------

type Step = { pic: ReactNode; text: ReactNode };

function Steps({ steps }: { steps: Step[] }) {
  return (
    <ol className="getapp-steps">
      {steps.map((s, i) => (
        <li key={i} className="getapp-step">
          <div className="getapp-pic" aria-hidden="true">{s.pic}</div>
          <div className="getapp-step-text"><span className="getapp-step-n">{i + 1}</span><span>{s.text}</span></div>
        </li>
      ))}
    </ol>
  );
}

/** A little drawing of a bar (toolbar, address bar) with one control lit up. */
function PicBar({ at, children, bottom }: { at: 'left' | 'right' | 'center'; children: ReactNode; bottom?: boolean }) {
  return (
    <div className="pic-screen" data-bottom={bottom || undefined}>
      <div className="pic-bar" data-at={at}>
        <span className="pic-url" />
        <span className="pic-hi">{children}</span>
      </div>
    </div>
  );
}

/** iOS: Share sits in the bar on most versions, and behind ⋯ on newer iPhones (Safari on iOS 26). */
function PicShareOrMore({ bottom }: { bottom?: boolean }) {
  return (
    <div className="pic-screen" data-bottom={bottom || undefined}>
      <div className="pic-bar" data-at="center">
        <span className="pic-hi"><Share size={18} /></span>
        <span className="pic-or">or</span>
        <span className="pic-hi"><Ellipsis size={18} /></span>
      </div>
    </div>
  );
}

/** A little drawing of a menu with one line lit up. */
function PicMenu({ title, items, hi, icon }: { title?: string; items: string[]; hi: number; icon?: ReactNode }) {
  return (
    <div className="pic-screen">
      {title && <div className="pic-menutitle"><span className="pic-hi small">{title}</span></div>}
      <div className="pic-menu">
        {items.map((t, i) => (
          <span key={t} className={i === hi ? 'pic-item pic-hi' : 'pic-item'}>{i === hi && icon}{t}</span>
        ))}
      </div>
    </div>
  );
}

/** A little drawing of a dialog with the button to press lit up. */
function PicDialog({ title, button }: { title: string; button: string }) {
  return (
    <div className="pic-screen">
      <div className="pic-dialog">
        <span className="pic-dialog-title">{title}</span>
        <span className="pic-dialog-row"><span className="pic-ghost">Cancel</span><span className="pic-hi">{button}</span></span>
      </div>
    </div>
  );
}

const B = ({ children }: { children: ReactNode }) => <strong>{children}</strong>;

/** Hand steps for a device whose browser has no install button (Safari on Mac, iPhone and iPad, Firefox on Android). */
export function stepsFor(p: Platform): Step[] {
  if (p.os === 'iphone' || p.os === 'ipad') {
    const where = p.os === 'ipad' ? 'at the top' : p.browser === 'safari' ? 'at the bottom' : 'next to the address bar';
    return [
      { pic: <PicShareOrMore bottom={p.os === 'iphone'} />,
        text: <>Tap <B>Share</B> {where}. It's the square with an arrow pointing up. <B>Can't see it?</B> Tap <B>⋯</B> (three dots) first. Share is in there.</> },
      { pic: <PicMenu items={['Copy', 'Add to Home Screen', 'Print']} hi={1} icon={<SquarePlus size={14} />} />,
        text: <>Scroll down and tap <B>Add to Home Screen</B>.</> },
      { pic: <PicDialog title="Lumen" button="Add" />,
        text: <>Tap <B>Add</B>. Lumen is now on your Home Screen.</> },
    ];
  }
  if (p.os === 'mac' && p.browser === 'safari') {
    return [
      { pic: <PicMenu title="File" items={['New Window', 'Add to Dock…', 'Close']} hi={1} />,
        text: <>At the top of the screen, click <B>File</B>, then <B>Add to Dock</B>.</> },
      { pic: <PicDialog title="Add to Dock" button="Add" />,
        text: <>Click <B>Add</B>. Lumen is now in your Dock.</> },
    ];
  }
  if (p.os === 'android' && p.browser === 'firefox') {
    return [
      { pic: <PicBar at="right"><EllipsisVertical size={18} /></PicBar>, text: <>Tap the <B>⋮</B> menu.</> },
      { pic: <PicMenu items={['Share', 'Install', 'Settings']} hi={1} icon={<SquarePlus size={14} />} />, text: <>Tap <B>Install</B>.</> },
      { pic: <PicDialog title="Add to Home screen" button="Add" />, text: <>Tap <B>Add</B>. Lumen is now on your Home screen.</> },
    ];
  }
  return menuSteps(p);
}

/** Menu steps for browsers with their own install button, for when it doesn't show up. */
export function menuSteps(p: Platform): Step[] {
  if (p.os === 'android') {
    if (p.browser === 'samsung') {
      return [
        { pic: <PicBar at="right" bottom><Menu size={18} /></PicBar>, text: <>Tap the <B>☰</B> menu at the bottom.</> },
        { pic: <PicMenu items={['Bookmarks', 'Add page to', 'Settings']} hi={1} icon={<SquarePlus size={14} />} />, text: <>Tap <B>Add page to</B>, then <B>Home screen</B>.</> },
        { pic: <PicDialog title="Add to Home screen" button="Add" />, text: <>Tap <B>Add</B>. Lumen is now on your Home screen.</> },
      ];
    }
    return [
      { pic: <PicBar at="right"><EllipsisVertical size={18} /></PicBar>, text: <>Tap the <B>⋮</B> menu at the top right.</> },
      { pic: <PicMenu items={['Downloads', 'Add to Home screen', 'Settings']} hi={1} icon={<SquarePlus size={14} />} />, text: <>Tap <B>Add to Home screen</B> (or <B>Install app</B>).</> },
      { pic: <PicDialog title="Install app" button="Install" />, text: <>Tap <B>Install</B>. Lumen is now on your Home screen.</> },
    ];
  }
  const desktop = p.os === 'windows' ? <> If it asks, tick <B>Create desktop shortcut</B>.</> : null;
  const menu = menuPathFor(p.browser);
  return [
    { pic: <PicBar at="right"><MonitorDown size={18} /></PicBar>,
      text: <>At the right end of the address bar, click the <B>install</B> button. It looks like a screen with an arrow. No button? Open the {menu.icon} menu and choose {menu.path}.</> },
    { pic: <PicDialog title="Install Lumen?" button="Install" />,
      text: <>Click <B>Install</B>. Lumen opens in its own window.{desktop}</> },
  ];
}

function menuPathFor(b: Browser): { icon: ReactNode; path: ReactNode } {
  if (b === 'edge') return { icon: <B>…</B>, path: <><B>Apps</B>, then <B>Install this site as an app</B></> };
  if (b === 'chrome') return { icon: <B>⋮</B>, path: <><B>Cast, save and share</B>, then <B>Install page as app</B></> };
  return { icon: <B>browser</B>, path: <><B>Install Lumen</B> (it may be under <B>Apps</B> or <B>Save and share</B>)</> };
}
