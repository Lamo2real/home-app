/**
 * "What it does" of a saved button (docs/SHORTCUTS.md "Changing a button"): its room, and either a light (off, the light
 * now, how bright, how warm) or a scene. It only changes what the button keeps: no lamp is touched.
 */
import { House, Lightbulb, Palette, Power, ScanLine } from 'lucide-react';
import { useState } from 'react';
import type { GroupId, ShortcutAction } from '../../../../shared/contract';
import { kelvinToContractMirek } from '../../lib/color';
import { HOME_GROUP, HOME_GROUP_NAME, listedGroups, groupById } from '../../lib/groups';
import { actionFromGroup, type ShortcutContext } from '../../lib/shortcuts';
import { useApp } from '../context';
import { BrightBlock, WarmBlock } from '../parts/light-keys';
import { NumberPad } from '../parts/NumberPad';

export type ButtonDoesProps = { action: ShortcutAction; context: ShortcutContext; onChange: (action: ShortcutAction) => void };

export function ButtonDoes({ action, context, onChange }: ButtonDoesProps) {
  const { home, zones, scenes } = context;
  const prefs = useApp((s) => s.prefs);
  const pending = useApp((s) => s.pending);
  const [typing, setTyping] = useState<'bright' | 'warm' | null>(null);
  const hue = action.type === 'hueScene' ? home.hueScenes.find((s) => s.id === action.sceneId) : undefined;
  const groupId: GroupId = action.type === 'hueScene' ? hue?.roomId ?? hue?.zoneId ?? HOME_GROUP : action.groupId ?? HOME_GROUP;
  const listed = listedGroups(home, prefs).filter((g) => g.lightIds.length);
  // The button's own room stays on offer, also when it is left out of the lists.
  const own = groupById(home, { zones }, groupId);
  const rooms = [{ id: HOME_GROUP, name: HOME_GROUP_NAME }, ...listed, ...(own && own.id !== HOME_GROUP && !listed.some((g) => g.id === own.id) ? [own] : [])];
  const light = action.type === 'set' ? action : null;
  /** Off has no light of its own: the next key starts from a plain one. */
  const lit = { type: 'set' as const, groupId, on: true, ...(light?.on ? { brightness: light.brightness, kelvin: light.kelvin, xy: light.xy } : {}) };
  const bright = (brightness: number) => onChange({ ...lit, brightness });
  const warm = (kelvin: number) => onChange({ type: 'set', groupId, on: true, ...(lit.brightness !== undefined ? { brightness: lit.brightness } : {}), kelvin });

  if (light && typing) {
    return (
      <NumberPad
        kind={typing} value={typing === 'bright' ? light.brightness ?? 100 : light.kelvin ?? 2700} name={own?.name ?? HOME_GROUP_NAME}
        onStep={typing === 'bright' ? bright : warm} onDone={typing === 'bright' ? bright : warm} onBack={() => setTyping(null)}
      />
    );
  }
  const now = () => { const got = actionFromGroup(home, zones, groupId, Object.fromEntries(Object.entries(pending).map(([k, p]) => [k, p.target]))); if (got) onChange(got); };
  const sceneId = scenes.find((s) => s.id === 'evening')?.id ?? scenes[0]?.id;
  return (
    <div className="button-does">
      <div className="does-keys" role="group" aria-label="A light or a scene">
        <button type="button" className="chip" aria-pressed={!!light} onClick={() => { if (!light) onChange({ type: 'set', groupId, on: true, brightness: 70, kelvin: 2700 }); }}>
          <Lightbulb size={20} aria-hidden="true" /> A light
        </button>
        <button type="button" className="chip" aria-pressed={!light} onClick={() => { if (light && sceneId) onChange({ type: 'scene', sceneId, groupId }); }}>
          <Palette size={20} aria-hidden="true" /> A scene
        </button>
      </div>
      {action.type !== 'hueScene' && (
        <>
          <h4 className="does-title">Which room?</h4>
          <div className="does-keys" role="group" aria-label="Which room?">
            {rooms.map((r) => (
              <button type="button" key={r.id} className="chip" aria-pressed={r.id === groupId} onClick={() => onChange({ ...action, groupId: r.id })}>
                {r.id === HOME_GROUP && <House size={18} aria-hidden="true" />} {r.name}
              </button>
            ))}
          </div>
        </>
      )}
      {light ? (
        <>
          <div className="does-keys">
            <button type="button" className="chip" aria-pressed={!light.on} onClick={() => onChange({ type: 'set', groupId, on: false })}>
              <Power size={18} aria-hidden="true" /> Lights off
            </button>
            <button type="button" className="btn" onClick={now}><ScanLine size={18} aria-hidden="true" /> Use the light now</button>
          </div>
          <BrightBlock
            value={light.brightness ?? 100} off={!light.on} mixed={light.on && light.brightness === undefined}
            light={{ xy: light.xy, mirek: light.kelvin ? kelvinToContractMirek(light.kelvin) : undefined }}
            onKey={bright} onSlide={bright} onType={() => setTyping('bright')}
          />
          <WarmBlock
            kelvin={light.kelvin ?? 2700} mixed={light.kelvin === undefined && !light.xy} colour={!!light.xy}
            onKey={warm} onSlide={warm} onType={() => setTyping('warm')}
          />
        </>
      ) : (
        <>
          <h4 className="does-title">Which scene?</h4>
          <div className="does-keys" role="group" aria-label="Which scene?">
            {scenes.map((s) => (
              <button type="button" key={s.id} className="chip" aria-pressed={action.type === 'scene' && action.sceneId === s.id} onClick={() => onChange({ type: 'scene', sceneId: s.id, groupId })}>
                {s.name}
              </button>
            ))}
            {home.hueScenes.map((s) => {
              const where = groupById(home, { zones }, s.roomId ?? s.zoneId ?? HOME_GROUP)?.name;
              return (
                <button type="button" key={s.id} className="chip" aria-pressed={action.type === 'hueScene' && action.sceneId === s.id} onClick={() => onChange({ type: 'hueScene', sceneId: s.id })}>
                  {s.name}{where ? ` (${where})` : ''}
                </button>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
