/**
 * In a lamp's panel while Automatic leaves it alone (docs/DAYLIGHT.md "By hand"): says so, and gives this one lamp back,
 * every light of it that is held.
 */
import { useState } from 'react';
import { saveOverFresh } from '../../lib/daylight';
import { playSound } from '../../lib/sound';
import { useAppStore } from '../context';
import { useDaylight } from '../useDaylight';

export function HeldNote({ lightIds }: { lightIds: readonly string[] }) {
  const store = useAppStore();
  const { data, take } = useDaylight();
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const held = data?.settings.auto ? lightIds.filter((id) => data.status.handsOff.includes(id)) : [];
  if (!held.length) return null;

  const giveBack = async () => {
    if (saving) return;
    setSaving(true);
    setFailed(false);
    try {
      // The API gives back one light at a time.
      for (const id of held) {
        const next = await saveOverFresh(store.provider, (s) => ({ ...s, giveBack: id }));
        store.forgetHandSet([id]);
        take(next);
      }
      void store.refresh();
    } catch {
      setFailed(true);
      playSound('error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="held-note">
      <p className="light-why" role="status">
        {failed ? 'Couldn’t give it back. Try again.' : 'You set this lamp. Automatic leaves it alone.'}
      </p>
      <button type="button" className="btn large" aria-disabled={saving || undefined} onClick={() => void giveBack()}>
        Give it back to Automatic
      </button>
    </div>
  );
}
