/**
 * "Colours of Sea" in the lamp panel and for several lamps (docs/LOOK.md "The lamp panel", lib/scene-colours.ts): one
 * press gives a lamp a colour of the scene that is on. Taken when the panel opens, so no key moves under a finger when
 * the lamp stops matching the scene.
 */
import { useEffect, useState } from 'react';
import type { GroupId, XY } from '../../../../shared/contract';
import { coloursIn, hueSceneOn, OWN_SCENES, sceneColours, type SceneColours } from '../../lib/scene-colours';
import { intendedHome } from '../../lib/scenes';
import { useAppStore } from '../context';
import { nearestBead } from '../look/words';
import { Opal, useGlow } from '../parts/lamp';

/** `key`: taken anew only when this changes (another lamp). */
export function useSceneColours(groupId: GroupId | null, key: string): SceneColours | null {
  const store = useAppStore();
  const [taken, setTaken] = useState<{ key: string; got: SceneColours | null }>({ key: '', got: null });
  if (taken.key !== key) {
    const { home, pending, prefs } = store.get();
    setTaken({ key, got: home ? sceneColours(store.scenes, intendedHome(home, pending), groupId, prefs.zones) : null });
  }
  // A scene of the Hue app that is on goes first; its colours are read from the bridge.
  useEffect(() => {
    const home = store.get().home, hue = home && hueSceneOn(home, groupId);
    if (!hue) return;
    let off = false;
    // Only an offer: when it can't be read, what Lumen knows stands, and nothing is said.
    void store.provider.getHueScene(hue.id).then((d) => {
      const colours = coloursIn(Object.values(d.lights), d.palette);
      if (!off && colours.length) setTaken({ key, got: { from: hue.name, colours } });
    }).catch(() => {});
    return () => { off = true; };
  }, [key]);
  return taken.got;
}

export function SceneColourRow({ offered, value, disabled, onPick }: { offered: SceneColours | null; value?: XY | null; disabled?: boolean; onPick: (xy: XY) => void }) {
  const glow = useGlow();
  if (!offered) return null;
  const title = offered.from === OWN_SCENES ? 'From your scenes' : `Colours of ${offered.from}`;
  return (
    <div className="recent-colours scene-colours" role="group" aria-label={title}>
      <p className="light-why">{title}</p>
      {offered.colours.map((xy) => (
        <button type="button" key={`${xy.x},${xy.y}`} className="recent-colour" disabled={disabled} aria-label={`${nearestBead(xy).name}, from ${offered.from}`}
          aria-pressed={!!value && Math.hypot(value.x - xy.x, value.y - xy.y) < 0.02} onClick={() => onPick(xy)}>
          <Opal on glow={glow({ xy, brightness: 45 })} />
        </button>
      ))}
    </div>
  );
}
