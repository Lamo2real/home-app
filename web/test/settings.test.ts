import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetInstallForTests, startInstallCapture } from '../src/lib/install';
import { Store } from '../src/state/store';
import { StoreContext } from '../src/ui/context';
import { ConfirmDialog, dialogKey, nextFocus } from '../src/ui/settings/ConfirmDialog';
import { FirstStop, landing, SCREENS, screenFor, isSettingsPath, settingsPath, tabFor, visibleScreens } from '../src/ui/settings/routes';
import { SettingsPage, sunStatus } from '../src/ui/settings/SettingsPage';
import { GetAppPanel } from '../src/ui/GetApp';
import { resetReleaseForTests, type Release } from '../src/lib/downloads';
import { getSoundSettings, resetSoundForTests, SOUND_KEY } from '../src/lib/sound';
import { FakeHue, memoryStorage } from './fake-provider';
import { bootStore } from './helpers';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const TABS = ['/', '/rooms', '/plan', '/scenes', '/settings'];

describe('Settings routes', () => {
  it('has the thirteen rows in the spec’s order', () => {
    expect(SCREENS.map((s) => s.label)).toEqual(['Getting started', 'My lights', 'Switches and devices', 'Automations', 'My home', 'Sun and weather', 'My building', 'Get the app', 'People', 'Me', 'Stop emails', 'Help', 'Credits']);
    expect(SCREENS.map((s) => settingsPath(s.id))).toEqual(
      ['/settings/start', '/settings/lights', '/settings/devices', '/settings/automations', '/settings/home', '/settings/sun', '/settings/building', '/settings/app', '/settings/people', '/settings/me', '/settings/emails', '/settings/help', '/settings/credits'],
    );
  });

  it('knows which screen a path opens', () => {
    expect(screenFor('/settings')).toBeNull();
    expect(screenFor('/settings/')).toBeNull();
    expect(screenFor('/settings/lights')).toBe('lights');
    expect(screenFor('/settings/help/')).toBe('help');
    expect(screenFor('/settings/nope')).toBeNull(); // an old or mistyped link shows the list
    expect(screenFor('/settingsx')).toBeUndefined();
    expect(screenFor('/')).toBeUndefined();
    expect(isSettingsPath('/settings/sun')).toBe(true);
    expect(isSettingsPath('/settingsy')).toBe(false);
  });

  it('lights the Settings tab for Settings, its screens and /get-app', () => {
    expect(tabFor('/settings', TABS)).toBe('/settings');
    for (const s of SCREENS) expect(tabFor(settingsPath(s.id), TABS)).toBe('/settings');
    expect(tabFor('/get-app', TABS)).toBe('/settings');
    expect(tabFor('/plan', TABS)).toBe('/plan');
    expect(tabFor('/somewhere', TABS)).toBe('/');
  });

  it('hides Get the app once Lumen is installed', () => {
    expect(visibleScreens(false)).toEqual(['lights', 'devices', 'automations', 'home', 'sun', 'building', 'app', 'me', 'help', 'credits']);
    expect(visibleScreens(true)).toEqual(['lights', 'devices', 'automations', 'home', 'sun', 'building', 'me', 'help', 'credits']);
  });

  it('shows People to the owner only', () => {
    expect(visibleScreens(true)).not.toContain('people');
    expect(visibleScreens(true, true)).toEqual(['lights', 'devices', 'automations', 'home', 'sun', 'building', 'people', 'me', 'help', 'credits']);
  });

  it('shows Getting started only for real homes and the new person’s demo', () => {
    expect(visibleScreens(false, false, true)).toEqual(['start', 'lights', 'devices', 'automations', 'home', 'sun', 'building', 'app', 'me', 'help', 'credits']);
    expect(visibleScreens(false)).not.toContain('start');
  });

  it('shows Stop emails only to an account that gets them', () => {
    expect(visibleScreens(true)).not.toContain('emails');
    expect(visibleScreens(true, false, false, true)).toEqual(['lights', 'devices', 'automations', 'home', 'sun', 'building', 'me', 'emails', 'help', 'credits']);
  });

  it('lands a return from Philips on My lights, keeping the query', () => {
    expect(landing('/settings', '?hue=linked', false)).toBe('/settings/lights?hue=linked');
    expect(landing('/settings', '?hue=error&reason=invalid_state', true)).toBe('/settings/lights?hue=error&reason=invalid_state');
    expect(landing('/settings/lights', '?hue=linked', false)).toBeNull();
  });

  it('sends a signed-in owner with no bridge to Getting started, but lets Settings screens and /get-app stay', () => {
    expect(landing('/', '', true)).toBe('/settings/start');
    expect(landing('/rooms', '?x=1', true)).toBe('/settings/start?x=1');
    expect(landing('/settings', '', true)).toBeNull();
    expect(landing('/settings/sun', '', true)).toBeNull();
    expect(landing('/get-app', '', true)).toBeNull();
    expect(landing('/rooms', '', false)).toBeNull();
  });

  it('picks the first page once per start: walking to the Plan with no bridge is not undone by the next message', () => {
    const first = new FirstStop();
    expect(first.to('/', '', true)).toBe('/settings/start');
    expect(first.to('/plan', '', true)).toBeNull(); // a failed save drew the gate again
    first.again(); // signed out, and in again
    expect(first.to('/', '', true)).toBe('/settings/start');
    const stay = new FirstStop();
    expect(stay.to('/rooms', '', false)).toBeNull();
    expect(stay.to('/rooms', '', true)).toBeNull(); // the bridge went away later: stay on the page
  });
});

describe('Confirm dialog logic', () => {
  it('Escape cancels, Tab is kept inside, other keys are left alone', () => {
    expect(dialogKey('Escape')).toBe('cancel');
    expect(dialogKey('Esc')).toBe('cancel');
    expect(dialogKey('Tab')).toBe('trap');
    expect(dialogKey('Enter')).toBeNull();
    expect(dialogKey(' ')).toBeNull();
  });

  it('Tab wraps round both ends; focus from outside lands at an end', () => {
    expect(nextFocus(2, 0, false)).toBe(1);
    expect(nextFocus(2, 1, false)).toBe(0);
    expect(nextFocus(2, 0, true)).toBe(1);
    expect(nextFocus(3, 2, true)).toBe(1);
    expect(nextFocus(3, -1, false)).toBe(0);
    expect(nextFocus(3, -1, true)).toBe(2);
    expect(nextFocus(0, 0, false)).toBe(-1);
  });
});

let root: Root | null = null;
let el: HTMLElement;

async function render(node: () => ReturnType<typeof createElement>, store?: Store) {
  el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  await act(async () => {
    root!.render(store ? createElement(StoreContext.Provider, { value: store }, node()) : node());
  });
}

const key = (k: string, shiftKey = false) =>
  act(async () => { document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: k, shiftKey, bubbles: true, cancelable: true })); });

beforeEach(() => {
  resetReleaseForTests('ready'); // never ask the real GitHub from a unit test
  vi.stubGlobal('matchMedia', () => ({ matches: false }));
  history.replaceState(null, '', '/settings');
  vi.stubGlobal('localStorage', memoryStorage());
  resetInstallForTests();
  startInstallCapture();
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  el?.remove();
  vi.unstubAllGlobals();
});

describe('Confirm dialog', () => {
  async function open() {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    const opener = document.createElement('button');
    opener.textContent = 'Disconnect…';
    document.body.append(opener);
    opener.focus();
    await render(() => createElement(ConfirmDialog, {
      title: 'Disconnect your lights?', confirmLabel: 'Yes, disconnect my lights', onConfirm, onCancel,
      children: 'Lumen stops turning your lights on and off.',
    }));
    const dialog = document.querySelector<HTMLElement>('[role="alertdialog"]')!;
    const [risky, safe] = [...dialog.querySelectorAll('button')];
    return { onConfirm, onCancel, opener, dialog, risky: risky!, safe: safe! };
  }

  it('names the action, says what happens, and focuses the safe button', async () => {
    const { dialog, risky, safe, opener } = await open();
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(document.getElementById(dialog.getAttribute('aria-labelledby')!)!.textContent).toBe('Disconnect your lights?');
    expect(document.getElementById(dialog.getAttribute('aria-describedby')!)!.textContent).toContain('stops turning your lights');
    expect(safe.textContent).toBe('Cancel');
    expect(safe.className).toContain('large');
    expect(risky.textContent).toBe('Yes, disconnect my lights');
    expect(risky.className).toContain('danger');
    expect(document.activeElement).toBe(safe);
    opener.remove();
  });

  it('Escape and the backdrop cancel; only the red button confirms', async () => {
    const { onConfirm, onCancel, risky, opener } = await open();
    await key('Escape');
    expect(onCancel).toHaveBeenCalledTimes(1);
    await act(async () => {
      document.querySelector('[data-testid="confirm-backdrop"]')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    });
    expect(onCancel).toHaveBeenCalledTimes(2);
    // A press inside the box is not the backdrop.
    await act(async () => { risky.parentElement!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); });
    expect(onCancel).toHaveBeenCalledTimes(2);
    await key('Enter'); // Enter on the focused safe button is the browser's click, not a confirm
    expect(onConfirm).not.toHaveBeenCalled();
    await act(async () => risky.click());
    expect(onConfirm).toHaveBeenCalledOnce();
    opener.remove();
  });

  it('keeps Tab inside, and gives focus back on close', async () => {
    const { risky, safe, opener } = await open();
    await key('Tab');
    expect(document.activeElement).toBe(risky);
    await key('Tab');
    expect(document.activeElement).toBe(safe);
    await key('Tab', true);
    expect(document.activeElement).toBe(risky);
    await act(async () => root!.unmount());
    root = null;
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  it('gives focus back to the button that was tapped even when tapping did not focus it (Safari)', async () => {
    const opener = document.createElement('button');
    opener.textContent = 'Forget where my home is…';
    document.body.append(opener);
    (document.activeElement as HTMLElement | null)?.blur();
    opener.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    expect(document.activeElement).toBe(document.body);
    await render(() => createElement(ConfirmDialog, {
      title: 'Forget where your home is?', confirmLabel: 'Yes', onConfirm: () => {}, onCancel: () => {}, children: 'x',
    }));
    expect(document.activeElement!.textContent).toBe('Cancel');
    await act(async () => root!.unmount());
    root = null;
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });
});

describe('Settings list and screens', () => {
  async function hueStore(linked = true) {
    const p = new FakeHue();
    p.linked = linked;
    return bootStore(p);
  }

  it('the list: big rows with an icon, a name and a status in words', async () => {
    await render(() => createElement(SettingsPage, { screen: null, email: 'me@example.com', onSignOut: () => {} }), await hueStore());
    expect(el.querySelector('h1')!.textContent).toBe('Settings');
    const rows = [...el.querySelectorAll<HTMLButtonElement>('.set-row-btn')];
    expect(rows.map((r) => r.querySelector('.set-row-name')!.textContent)).toEqual(['Getting started', 'My lights', 'Switches and devices', 'Automations', 'My home', 'Sun and weather', 'My building', 'Get the app', 'Me', 'Help', 'Credits']);
    expect(rows.every((r) => r.querySelector('svg'))).toBe(true);
    expect(rows[0]!.textContent).toBe('Getting startedYour lamps work');
    expect(rows[1]!.textContent).toContain('Connected · 2 lights');
    expect(rows[1]!.querySelector('.set-status')!.getAttribute('data-tone')).toBe('ok');
    expect(rows[2]!.textContent).toBe('Switches and devicesSwitches, sensors and lamps');
    expect(rows[3]!.textContent).toBe('AutomationsWake up, sleep and timers');
    expect(rows[5]!.textContent).toContain('Not set up yet');
    expect(rows[6]!.textContent).toBe('My buildingNot chosen yet');
    expect(rows[5]!.querySelector('.set-status')!.getAttribute('data-tone')).toBe('warn');
    expect(rows[7]!.textContent).toMatch(/^Get the appPut Lumen on this/);
    expect(rows[8]!.textContent).toContain('me@example.com');
    expect(rows[9]!.textContent).toContain('Something not working?');
    await act(async () => rows[5]!.click());
    expect(location.pathname).toBe('/settings/sun');
  });

  it('Sun and weather status names the area and says whether north is set', () => {
    expect(sunStatus(undefined)).toEqual({ tone: 'warn', text: 'Not set up yet' });
    expect(sunStatus({ lat: 59.3293, lon: 18.0686, northDeg: 180 })).toEqual({ tone: 'ok', text: 'Stockholm area · all set' });
    expect(sunStatus({ lat: 57.7, lon: 11.97, northDeg: 0 })).toEqual({ tone: 'warn', text: 'Gothenburg area · turn the compass' });
    expect(sunStatus({ lat: 0, lon: -150, northDeg: 90 })).toEqual({ tone: 'ok', text: 'Home place saved · all set' });
    // A home whose north really is 0°: set once the owner turned or confirmed the compass.
    expect(sunStatus({ lat: 57.7, lon: 11.97, northDeg: 0 }, true)).toEqual({ tone: 'ok', text: 'Gothenburg area · all set' });
  });

  it('the Sun and weather row says "all set" for a 0° north the owner confirmed', async () => {
    const s = await hueStore();
    s.setSite({ lat: 59.3293, lon: 18.0686 });
    await render(() => createElement(SettingsPage, { screen: null }), s);
    const row = () => [...el.querySelectorAll('.set-row-btn')].find((r) => r.textContent!.includes('Sun and weather'))!;
    expect(row().textContent).toContain('turn the compass');
    await act(async () => s.confirmNorth());
    expect(row().textContent).toContain('Stockholm area · all set');
  });

  it('desktop: with no row chosen, the first row (My lights) is open, not an empty panel', async () => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('min-width'), addEventListener: () => {}, removeEventListener: () => {} }));
    await render(() => createElement(SettingsPage, { screen: null }), await hueStore());
    expect(el.textContent).not.toContain('Pick a row');
    const screen = el.querySelector('.set-screen')!;
    expect(screen.getAttribute('data-screen')).toBe('lights');
    expect(screen.querySelector('h2')!.textContent).toBe('My lights');
    expect(screen.textContent).toContain('Your lights are connected');
    expect(el.querySelector('.set-row-btn[data-screen="lights"]')!.getAttribute('aria-current')).toBe('page');
    // Nothing to go back to: the list is right there.
    expect(el.querySelector('button[aria-label="Back to Settings"]')).toBeNull();
  });

  it('desktop: a deep link still opens its own screen', async () => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('min-width'), addEventListener: () => {}, removeEventListener: () => {} }));
    history.replaceState(null, '', '/settings/help');
    await render(() => createElement(SettingsPage, { screen: 'help' }), await hueStore());
    expect(el.querySelector('.set-screen')!.getAttribute('data-screen')).toBe('help');
    expect(el.querySelector('.set-row-btn[data-screen="help"]')!.getAttribute('aria-current')).toBe('page');
    expect(el.querySelector('.set-row-btn[data-screen="lights"]')!.getAttribute('aria-current')).toBeNull();
  });

  it('phone: the list alone, no screen opened by itself', async () => {
    await render(() => createElement(SettingsPage, { screen: null }), await hueStore());
    expect(el.querySelector('.set-screen')).toBeNull();
    expect(el.querySelector('.set-list')).not.toBeNull();
  });

  describe('Me → Sounds', () => {
    beforeEach(() => resetSoundForTests());

    async function me() {
      await render(() => createElement(SettingsPage, { screen: 'me', email: 'me@example.com', onSignOut: () => {} }), await hueStore());
      const toggle = el.querySelector<HTMLButtonElement>('.toggle-row')!;
      const slider = el.querySelector<HTMLInputElement>('.sound-slider')!;
      return { toggle, slider, value: () => el.querySelector('.sound-volume-value')!.textContent };
    }
    const setRange = (input: HTMLInputElement, v: number) => act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, String(v));
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });

    it('a big switch, on by default, and a 0–100 % slider at 70 % that steps in 5s', async () => {
      const { toggle, slider, value } = await me();
      expect(toggle.getAttribute('role')).toBe('switch');
      expect(toggle.getAttribute('aria-checked')).toBe('true');
      expect(toggle.textContent).toContain('On');
      expect([slider.min, slider.max, slider.step, slider.value]).toEqual(['0', '100', '5', '70']);
      expect(slider.labels![0]!.textContent).toBe('How loud');
      expect(value()).toBe('70 %');
      expect(slider.getAttribute('aria-valuetext')).toBe('70 %');
      expect([...el.querySelectorAll('.sound-samples button')].map((b) => b.textContent)).toEqual([
        'Hear the tap', 'Hear the “oops” buzz',
      ]);
    });

    it('moving the slider shows the new % and is remembered on this device', async () => {
      const { slider, value } = await me();
      await setRange(slider, 35);
      expect(value()).toBe('35 %');
      expect(getSoundSettings().volume).toBe(35);
      expect(JSON.parse(localStorage.getItem(SOUND_KEY)!)).toEqual({ on: true, volume: 35 });
    });

    it('off: the slider and the sample buttons are greyed out and inert', async () => {
      const { toggle, slider } = await me();
      await act(async () => toggle.click());
      expect(toggle.getAttribute('aria-checked')).toBe('false');
      expect(toggle.textContent).toContain('Off');
      const more = el.querySelector<HTMLElement>('.sound-more')!;
      expect(more.hasAttribute('inert')).toBe(true);
      expect(more.getAttribute('data-off')).toBe('true');
      expect(slider.disabled).toBe(true);
      expect([...el.querySelectorAll<HTMLButtonElement>('.sound-samples button')].every((b) => b.disabled)).toBe(true);
      expect(JSON.parse(localStorage.getItem(SOUND_KEY)!)).toEqual({ on: false, volume: 70 });
      await act(async () => toggle.click());
      expect(more.hasAttribute('inert')).toBe(false);
      expect(slider.disabled).toBe(false);
    });

    it('is there in the demo too', async () => {
      await render(() => createElement(SettingsPage, { screen: 'me' }), await hueStore());
      expect(el.querySelector('.toggle-row')).not.toBeNull();
    });
  });

  it('headings never skip a level: phone h1 → h2, desktop h1 → h2 → h3', async () => {
    const outline = () => [...el.querySelectorAll('h1, h2, h3, h4, h5')].map((h) => h.tagName);
    history.replaceState(null, '', '/settings/home');
    await render(() => createElement(SettingsPage, { screen: 'home' }), await hueStore());
    expect(outline()).toEqual(['H1', 'H2', 'H2']);
    await act(async () => root!.unmount());
    el.remove();

    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('min-width'), addEventListener: () => {}, removeEventListener: () => {} }));
    history.replaceState(null, '', '/settings/app');
    await render(() => createElement(SettingsPage, { screen: 'app' }), await hueStore());
    expect(outline()).toEqual(['H1', 'H2', 'H3', 'H3']);
    await act(async () => [...el.querySelectorAll<HTMLButtonElement>('.getapp-tile')][0]!.click());
    // A desktop tile: its title, then "The first time you open it" one level below.
    expect(outline()).toEqual(['H1', 'H2', 'H3', 'H3', 'H4', 'H5']);
  });

  it('My lights: no file paths or raw codes, only plain words (details folded away)', async () => {
    history.replaceState(null, '', '/settings/lights?hue=error&reason=access_denied');
    const s = await hueStore(false);
    await render(() => createElement(SettingsPage, { screen: 'lights' }), s);
    const alert = el.querySelector('[role="alert"]')!;
    expect(alert.textContent).toContain('You said no on the Philips page.'); // not "unplug the bridge": that can't help here
    expect(alert.textContent).not.toContain('unplug');
    const details = alert.querySelector('details')!;
    expect(details.open).toBe(false);
    expect(details.textContent).toContain('access_denied');
    expect(alert.textContent!.replace(details.textContent!, '')).not.toMatch(/access_denied|Details:/);
  });

  it('not connected: the row says so in amber, with what to do', async () => {
    await render(() => createElement(SettingsPage, { screen: null }), await hueStore(false));
    const row = el.querySelector('.set-row-btn[data-screen="lights"]')!;
    expect(row.textContent).toContain('Not connected yet. Open to connect');
    expect(row.querySelector('.set-status')!.getAttribute('data-tone')).toBe('warn');
  });

  it('installed: no Get the app row', async () => {
    localStorage.setItem('lumen.installed', '1');
    resetInstallForTests();
    startInstallCapture();
    await render(() => createElement(SettingsPage, { screen: null }), await hueStore());
    expect([...el.querySelectorAll('.set-row-name')].map((n) => n.textContent)).not.toContain('Get the app');
  });

  it('a screen on the phone: big back button, its own title, no list', async () => {
    history.replaceState(null, '', '/settings/help');
    await render(() => createElement(SettingsPage, { screen: 'help' }), await hueStore());
    expect(el.querySelector('.set-list')).toBeNull();
    expect(el.querySelector('h1')!.textContent).toBe('Help');
    const back = el.querySelector<HTMLButtonElement>('button[aria-label="Back to Settings"]')!;
    expect(back.textContent).toBe(' Settings');
    expect(back).toBeTruthy();
    const questions = [...el.querySelectorAll('.help-q')].map((q) => q.textContent!.trim());
    // In the order a new person meets them (docs/GETTING-STARTED.md "Help"): the steps first, then what goes wrong.
    expect(questions).toEqual([
      '1. I got an email from Lumen. What now?', 'The password in my email stopped working', '2. Connect your lights',
      '3. Make your rooms', '4. Say where you live', '5. Put Lumen on this device', 'Put my lamps where they really are',
      'Change all the lamps at once', 'Show me my steps again', 'I see a home that is not mine', 'A lamp doesn’t turn on', 'How do I add a new bulb?', 'I’m offline',
      'Is Lumen up to date?',
    ]);
    expect(el.querySelectorAll('.help-card .btn')).toHaveLength(12); // the last is Check for updates
    await act(async () => back.click());
    expect(location.pathname).toBe('/settings');
  });

  it('My lights, not connected: one question, one verb button, and the steps folded away', async () => {
    await render(() => createElement(SettingsPage, { screen: 'lights' }), await hueStore(false));
    expect(el.textContent).toContain('Do you have the Hue Bridge, the small white box? Lumen needs it. Bulbs that only use Bluetooth can’t be used.');
    const help = el.querySelector<HTMLDetailsElement>('.set-screen details.set-more')!;
    expect(help.open).toBe(false);
    expect(help.querySelector('summary')!.textContent!.trim()).toBe('Help me');
    expect(el.querySelectorAll('.steps li')).toHaveLength(4);
    // Before linking (docs/HUE.md): the bridge must be in the same Philips account first.
    expect(el.querySelector('.steps li')!.textContent).toBe('Set up the bridge in the Hue app with the Philips account you will use here.');
    expect([...el.querySelectorAll('button')].some((b) => b.textContent!.includes('Connect my lights'))).toBe(true);
    for (const jargon of ['OAuth', 'API', 'bridge ID', 'standalone']) expect(el.textContent).not.toContain(jargon);
  });

  it('Me: signing out asks first, and Cancel keeps you signed in', async () => {
    const onSignOut = vi.fn();
    await render(() => createElement(SettingsPage, { screen: 'me', email: 'me@example.com', onSignOut }), await hueStore());
    expect(el.textContent).toContain('me@example.com');
    await act(async () => [...el.querySelectorAll('button')].find((b) => b.textContent!.includes('Sign out'))!.click());
    const dialog = document.querySelector('[role="alertdialog"]')!;
    expect(dialog.textContent).toContain('Sign out of Lumen?');
    expect(document.activeElement!.textContent).toBe('Cancel');
    await act(async () => (document.activeElement as HTMLButtonElement).click());
    expect(onSignOut).not.toHaveBeenCalled();
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    await act(async () => [...el.querySelectorAll('button')].find((b) => b.textContent!.includes('Sign out'))!.click());
    await act(async () => [...document.querySelectorAll('button')].find((b) => b.textContent === 'Yes, sign me out')!.click());
    expect(onSignOut).toHaveBeenCalledOnce();
  });
});

describe('Get the app wording per device', () => {
  async function panelAs(userAgent: string, maxTouchPoints = 0, release: Release = 'ready') {
    vi.stubGlobal('navigator', { ...navigator, userAgent, maxTouchPoints, userAgentData: undefined, standalone: undefined });
    resetReleaseForTests(release);
    resetInstallForTests();
    startInstallCapture();
    await render(() => createElement(GetAppPanel));
    return el.querySelector('[data-testid="getapp-this"]')!.textContent!;
  }

  it('a Mac gets the download, whatever the browser, and the first-open steps', async () => {
    const text = await panelAs('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Safari/605.1.15');
    expect(text).toContain('Download Lumen for Mac');
    expect(el.querySelector<HTMLAnchorElement>('[data-testid="getapp-this"] a.getapp-download')!.href)
      .toBe('https://github.com/Lamo2real/home-app/releases/download/desktop-latest/Lumen-mac.dmg');
    expect(text).toContain('Open Anyway');
    expect(text).toContain('Privacy & Security');
    expect(text).not.toMatch(/open it in Safari|too old/);
    // The browser install is never the Mac path: one small closed link, and never File → Add to Dock.
    expect(text).not.toContain('Add to Dock');
    const toggle = [...el.querySelectorAll('button')].find((b) => b.textContent!.includes('or install from the browser instead'))!;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    await act(async () => toggle.click());
    expect(el.textContent).not.toContain('Add to Dock');
    expect(el.textContent).toContain('open it in Chrome or Edge');
  });

  const MAC_CHROME = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

  it('the big button says the OS and the file, and never turns into "Download again"', async () => {
    await panelAs(MAC_CHROME);
    const a = el.querySelector<HTMLAnchorElement>('[data-testid="getapp-this"] a.getapp-download')!;
    expect(a.textContent!.trim()).toBe('Download Lumen for Mac (.dmg)');
    expect(el.querySelector('[data-testid="getapp-started"]')!.textContent).toBe('');
    a.addEventListener('click', (e) => e.preventDefault());
    await act(async () => a.click());
    expect(a.textContent!.trim()).toBe('Download Lumen for Mac (.dmg)');
    expect(el.querySelector('[data-testid="getapp-started"]')!.textContent)
      .toBe("Your download has started. Can't find it? Look in your Downloads folder, or click the button again.");
    expect(el.textContent).not.toContain('Download again');
  });

  it('before the release exists: "being prepared", and the browser install as the way in for now', async () => {
    const text = await panelAs(MAC_CHROME, 0, 'missing');
    expect(text).toContain('The download for Mac is being prepared. Try again in a few minutes.');
    expect(el.querySelector('[data-testid="getapp-this"] a.getapp-download')).toBeNull();
    expect(text).toContain('or install from the browser instead');
    expect(text).not.toContain('Open Anyway');
  });

  it('while asking GitHub, no link yet; an unknown answer still shows the button', async () => {
    vi.stubGlobal('fetch', () => new Promise(() => {})); // GitHub hasn't answered yet
    await panelAs(MAC_CHROME, 0, 'checking');
    expect(el.querySelector('[data-testid="getapp-this"] a.getapp-download')).toBeNull();
    await panelAs(MAC_CHROME, 0, 'unknown');
    expect(el.querySelector('[data-testid="getapp-this"] a.getapp-download')).not.toBeNull();
  });

  it('iPhone: every tap in order, Share behind ⋯ first (Safari on iOS 26)', async () => {
    const text = await panelAs('Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1', 5);
    expect([...el.querySelectorAll('[data-testid="getapp-this"] .guide-step strong')].map((e) => e.textContent))
      .toEqual(['three dots', 'Share', 'View More', 'Add to Home Screen', 'Add']);
    expect(text).toContain('Tap the three dots next to the web address.');
    expect(text).toContain('See the Share square already? Tap that and skip step 2.');
  });

  it('Windows and Linux read as devices: "this Windows computer", "on the Linux computer"', async () => {
    const text = await panelAs('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.2903.70');
    expect(text).toContain('Your Windows computer · Edge');
    expect(text).toContain('Download Lumen for Windows');
    expect(text).toContain('More info, then Run anyway');
    // The browser install is one small link, closed: none of its steps show.
    expect(text).toContain('or install from the browser instead');
    expect(el.querySelector('.getapp-instead-body')).toBeNull();
    await act(async () => el.querySelector<HTMLButtonElement>('.getapp-tile[data-device="linux"]')!.click());
    const other = el.querySelector('[data-testid="getapp-steps-linux"]')!.textContent!;
    expect(other).toContain('On a Linux computer');
    expect(other).toContain('Download Lumen for Linux');
    expect(other).toContain('Or get the .deb file');
    expect(other).toContain('Allow executing as program');
    expect(el.textContent).not.toMatch(/this Windows(?! computer)|the Linux(?! computer)/);
  });
});
