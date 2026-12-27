import { AlertTriangle, Sunset } from 'lucide-react';
import { useCallback, useEffect, useId, useState } from 'react';
import type { DaylightResponse, DaylightSettings } from '../../../../shared/contract';
import {
  BRIGHTNESS_CHOICES, DEFAULT_DAYLIGHT, brightnessChoice, daylightLine, roomOn, withEveryRoom, withRoom,
} from '../../lib/daylight';
import { playSound } from '../../lib/sound';
import { ProviderError } from '../../providers/types';
import { useApp, useAppStore } from '../context';
import { useHeading } from './headings';

const REFRESH_MS = 5 * 60_000;

/**
 * Settings → Sun and weather → Lights follow the daylight (docs/DAYLIGHT.md "What the owner sees"): one big
 * switch, then which rooms and how bright, and a plain-words line about tonight. Every change saves at once
 * (`PUT /api/daylight`) with the success sound; the worker in AWS does the rest, with or without the app open.
 */
export function DaylightSettingsCard() {
  const H = useHeading();
  const H2 = useHeading(1);
  const store = useAppStore();
  const provider = store.provider;
  const home = useApp((s) => s.home);
  const rooms = home?.rooms ?? [];
  // Where the home is, and the save that took it to the API: tonight is asked for again after either.
  const placed = useApp((s) => `${s.layout.version}:${s.layout.site?.lat ?? ''},${s.layout.site?.lon ?? ''}`);
  const id = useId();
  const [data, setData] = useState<DaylightResponse | null>(null);
  const [trouble, setTrouble] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await provider.getDaylight());
      setTrouble(null);
    } catch {
      setTrouble("Couldn't load this just now. It tries again by itself.");
    }
  }, [provider]);

  useEffect(() => {
    void load();
    const t = window.setInterval(() => void load(), REFRESH_MS);
    return () => window.clearInterval(t);
  }, [load, placed]);

  const settings = data?.settings ?? DEFAULT_DAYLIGHT;
  const save = async (next: DaylightSettings) => {
    const before = data;
    if (data) setData({ ...data, settings: next });
    setSaving(true);
    try {
      setData(await provider.saveDaylight(next));
      setTrouble(null);
      playSound('success');
    } catch (e) {
      setData(before);
      // Only a lost connection is the internet's fault; a refused save is not.
      setTrouble(e instanceof ProviderError && e.code === 'network'
        ? "Couldn't save that. Check your internet and try again."
        : "Couldn't save that. Try again.");
      playSound('error');
    } finally {
      setSaving(false);
    }
  };

  const allRoomIds = rooms.map((r) => r.id);
  const every = settings.roomIds === null;
  const line = data ? daylightLine(data.status, settings, { now: new Date() }) : null;

  return (
    <section className="panel set-card set-toggle-card daylight-card" aria-labelledby={`${id}-h`} aria-busy={saving || undefined}>
      <H className="section-title" id={`${id}-h`}>Lights follow the daylight</H>
      <p className="set-help">
        When it gets dark outside, Lumen turns your lights on, a little at a time. On cloudy days they come on a bit earlier.
      </p>

      <button
        type="button" className="toggle-row" role="switch" aria-checked={settings.enabled}
        disabled={!data} onClick={() => void save({ ...settings, enabled: !settings.enabled })}
      >
        <Sunset size={22} aria-hidden="true" />
        <span className="toggle-row-text">
          <span className="toggle-row-name">Turn my lights on when it gets dark</span>
          <span className="toggle-row-state">{settings.enabled ? 'On' : 'Off'}</span>
        </span>
        <span className="switch" aria-hidden="true" data-on={settings.enabled} />
      </button>

      {line && (
        <div className="daylight-status" role="status">
          <p>{line.text}</p>
          {line.notes.map((n) => <p key={n} className="set-help">{n}</p>)}
        </div>
      )}

      {trouble && (
        <div className="notice warn problem" role="alert">
          <AlertTriangle size={16} />
          <div><span>{trouble}</span></div>
        </div>
      )}

      {settings.enabled && (
        <div className="daylight-more">
          <H2 className="set-label" id={`${id}-rooms`}>Which rooms?</H2>
          <ul className="daylight-rooms" aria-labelledby={`${id}-rooms`}>
            <li>
              <button
                type="button" className="daylight-room" role="switch" aria-checked={every}
                onClick={() => void save(withEveryRoom(settings, !every, allRoomIds))}
              >
                <span>Every room</span>
                <span className="switch" aria-hidden="true" data-on={every} />
              </button>
            </li>
            {!every && rooms.map((room) => {
              const on = roomOn(settings, room.id);
              return (
                <li key={room.id}>
                  <button
                    type="button" className="daylight-room" role="switch" aria-checked={on}
                    onClick={() => void save(withRoom(settings, room.id, !on, allRoomIds))}
                  >
                    <span>{room.name}</span>
                    <span className="switch" aria-hidden="true" data-on={on} />
                  </button>
                </li>
              );
            })}
          </ul>

          <H2 className="set-label" id={`${id}-bright`}>How bright when it is dark?</H2>
          <div className="segmented choice-seg" role="group" aria-labelledby={`${id}-bright`}>
            {BRIGHTNESS_CHOICES.map((c) => (
              <button
                key={c.value} type="button" className="seg" aria-pressed={brightnessChoice(settings.brightness) === c.value}
                onClick={() => void save({ ...settings, brightness: c.value })}
              >{c.label}</button>
            ))}
          </div>

          <p className="set-help">
            Lumen never turns a light off. If you change a light yourself, Lumen leaves it alone until tomorrow evening.
          </p>
        </div>
      )}
    </section>
  );
}
