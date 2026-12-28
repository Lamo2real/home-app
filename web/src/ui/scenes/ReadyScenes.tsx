/** The ready-made scenes, one kind at a time (docs/MODES.md "Ready-made", D8): the keys of the kinds over their cards. */
import type { ReactNode } from 'react';
import { SCENE_KINDS, type SceneKind } from '../../lib/ready-scenes';

export function ReadyScenes({ kind, onKind, children, after }: { kind: SceneKind; onKind: (kind: SceneKind) => void; children: ReactNode; after?: ReactNode }) {
  return (
    <section className="section" aria-labelledby="ready-made">
      <div className="section-head">
        <div>
          <h2 className="section-title" id="ready-made">Ready-made</h2>
        </div>
      </div>
      <div className="segmented scene-seg scene-kinds" role="group" aria-label="Kind of scene">
        {SCENE_KINDS.map((k) => <button type="button" key={k} className="seg" aria-pressed={k === kind} onClick={() => onKind(k)}>{k}</button>)}
      </div>
      <div className="scene-shelf">
        <div className="scene-grid all">{children}</div>
      </div>
      {after}
    </section>
  );
}
