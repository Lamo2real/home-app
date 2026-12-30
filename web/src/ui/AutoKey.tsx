/**
 * The Automatic key on Home (docs/DAYLIGHT.md "What the owner sees"): one press and the lamps that are on follow
 * the day, one press and they stop. Beside it, in plain words, what they are doing. It stands on its own line under
 * the keys at the top, in every view of the home.
 */
import { Check, SunMoon } from 'lucide-react';
import { useRef, useState } from 'react';
import { NONE_PICKED, askForCard, askForPick, autoSentence, needsPick, saveOverFresh, sunIsDown, whyNot } from '../lib/daylight';
import { playSound } from '../lib/sound';
import { navigate, useApp, useAppStore } from './context';
import { useDaylight } from './useDaylight';
import { useTallPhone } from './Walk';

export function AutoKey({ visible }: { visible: boolean }) {
  const status = useApp((s) => s.status);
  const ready = status === 'ready' || status === 'unlinked' || status === 'hue_busy';
  return ready ? <Key visible={visible} unlinked={status === 'unlinked'} /> : null;
}

function Key({ visible, unlinked }: { visible: boolean; unlinked: boolean }) {
  const store = useAppStore();
  const provider = store.provider;
  const site = useApp((s) => s.layout.site);
  const short = useTallPhone();
  const { data, take } = useDaylight(visible);
  const [pressed, setPressed] = useState<boolean | null>(null);
  const busy = useRef(false);
  const [saving, setSaving] = useState(false);
  const [slow, setSlow] = useState(false);
  const [failed, setFailed] = useState(false);

  const on = pressed ?? !!data?.settings.auto;
  const why = data ? whyNot(data.status, unlinked) : null;
  const now = new Date();
  const says = data && on && !why ? autoSentence(data.status, { now, night: !!site && sunIsDown(site, now) }) : null;

  const press = async () => {
    if (busy.current) return;
    busy.current = true;
    const auto = !on; // what the key shows, turned round
    setSaving(true);
    setFailed(false);
    const late = window.setTimeout(() => setSlow(true), 600);
    try {
      // Something is missing: nothing is saved, and the press goes where it can be put right.
      const missing = auto ? whyNot((data ?? await provider.getDaylight()).status, unlinked) : null;
      if (missing) { navigate(missing.path); return; }
      // No lamp was ever picked: nothing starts, and the card asks which.
      if (auto && (!data || needsPick(data.settings)) && needsPick((await provider.getDaylight()).settings)) {
        askForPick();
        navigate('/settings/sun');
        return;
      }
      setPressed(auto);
      take(await saveOverFresh(provider, (now) => ({ ...now, auto })));
      store.forgetHandSet();
      void store.refresh();
    } catch {
      setFailed(true);
      playSound('error');
    } finally {
      window.clearTimeout(late);
      setSlow(false);
      setSaving(false);
      setPressed(null);
      busy.current = false;
    }
  };

  const none = on && !why && data?.settings.lightIds?.length === 0;
  const sentence = none ? NONE_PICKED : says ? (short ? says.short : says.full) : null;
  const text = failed ? 'Couldn’t save that. Try again.' : slow ? 'Saving…' : why?.text ?? sentence;
  const open = () => {
    const path = why?.path ?? '/settings/sun';
    if (!why) askForCard();
    navigate(path);
  };
  const plain = failed || slow || !!why;
  return (
    <div className="auto-line" aria-busy={saving || undefined}>
      <button
        type="button" className="chip glass labelled auto-key" role="switch" aria-checked={on} aria-label="Automatic lamps"
        aria-disabled={saving || undefined} onClick={() => void press()}
      >
        {on ? <Check size={20} strokeWidth={1.9} aria-hidden="true" /> : <SunMoon size={20} strokeWidth={1.8} aria-hidden="true" />}
        <span className="chip-text">Automatic</span>
      </button>
      <span className="sr-only" role="status">{text}</span>
      {text && (
        <button
          type="button" className="chip glass auto-say" title={plain || none ? text : says?.full}
          aria-label={plain || none ? undefined : `Automatic lamps: ${says?.full} Show more`} onClick={open}
        >
          <span>{text}</span>
        </button>
      )}
    </div>
  );
}
