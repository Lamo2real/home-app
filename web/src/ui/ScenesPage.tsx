/**
 * The Scenes page (docs/MODES.md, docs/LOOK.md "Pages"): the owner's buttons, a mood in words, their own scenes in
 * folders, the ready-made ones by kind, the Hue app's, and ideas. Cards carry a photograph taken from the person's own
 * 3D home; "More" on a card holds everything else.
 */
import { Check, Ellipsis, Images, MoveHorizontal, Pencil, Play, Plus, Search, SquarePlus } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AppScene, HueScene, LightTarget, ShortcutAction, XY } from '../../../shared/contract';
import { MODE_LIMITS } from '../../../shared/contract';
import { rgbToHex, xyToRgb } from '../lib/color';
import { listedGroups, inOrder, type Group } from '../lib/groups';
import { dropCardStep } from '../lib/home-history';
import {
  canMix, copyToGroup, describeMode, draftFromScene, duplicateScene, freeName, mixTargets, moveToFolder, newDraft, newFolderId, openSuggestions, readyChange,
  reorder, sceneFromDraft, suggestionScene, type ModeDraft,
} from '../lib/modes';
import { photoLights, type PhotoColour } from '../lib/photo-colours';
import { matchRooms } from '../lib/placement';
import { removeFolder, saveFolder, setSceneOrder } from '../lib/prefs';
import { activeIn, readyMade, sceneTargets, type SceneKind } from '../lib/ready-scenes';
import { intendedHome, resolveTarget, roomList, roomScenes, roomScenesText } from '../lib/scenes';
import { SCENE_PREFIX } from '../lib/search';
import { fromShared, readShare, sharedScene, shareLink, SHARE_PREFIX } from '../lib/share-scene';
import { spreadLights, spreadWhy, type Spread } from '../lib/spatial-scene';
import { useApp, useAppStore } from './context';
import { ShortcutTiles } from './home/ShortcutTiles';
import { KeepSheet } from './room/KeepSheet';
import { SheetOver } from './room/SheetOver';
import { ModeEditor } from './ModeEditor';
import { MoodBox } from './mood/MoodBox';
import { useMediaQuery } from './media';
import { markMore } from './motion';
import { ConnectHue, NoLamps, NOT_ON_PLAN } from './parts/empty';
import { DARK, Photo, SceneMark } from './parts/Photo';
import { Folders } from './scenes/Folders';
import { FromPhoto } from './scenes/FromPhoto';
import { HueSceneEditor } from './scenes/HueSceneEditor';
import { Placed } from './scenes/Placed';
import { Playing } from './scenes/Playing';
import { ReadyScenes } from './scenes/ReadyScenes';
import { SceneMenu } from './scenes/SceneMenu';
import { SharedSheet } from './scenes/Share';
import { ConfirmDialog } from './settings/ConfirmDialog';
import { noteUndo } from './undo-note';

/** `ready`: the draft changes a ready-made scene, so it is kept beside it, not as a scene of its own. */
type Editing = { draft: ModeDraft; saved: boolean; ready?: boolean };
/** The card whose More is open, and the shelf it stands on (null: found by a search, so it has no order). */
type Menu = { id: string; shelf: string[] | null };

export function ScenesPage() {
  const store = useAppStore();
  const home = useApp((s) => s.home);
  const pending = useApp((s) => s.pending);
  const custom = useApp((s) => s.customScenes);
  const prefs = useApp((s) => s.prefs);
  const layout = useApp((s) => s.layout);
  const mode = useApp((s) => s.mode);
  const status = useApp((s) => s.status);
  const [picked, setScope] = useState<string | null>(null);
  const [naming, setNaming] = useState<string | null>(null);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [saving, setSaving] = useState(false);
  // The message at the top is behind the editor's card: a save that did not work is said on the card too.
  const [saveFailed, setSaveFailed] = useState(false);
  const message = useApp((s) => s.message);
  const [adding, setAdding] = useState<string | null>(null);
  // Deleting a saved scene asks first: it can't be brought back.
  const [deleting, setDeleting] = useState<{ id: string; name: string } | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteFailed, setDeleteFailed] = useState(false);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [folderId, setFolder] = useState<string | null>(null);
  const [kind, setKind] = useState<SceneKind>('Every day');
  const [query, setQuery] = useState('');
  // The scene a search sent us to, until its card has been brought into sight.
  const [sought, setSought] = useState<string | null>(null);
  const [buttonFor, setButtonFor] = useState<ShortcutAction | null>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const [making, setMaking] = useState<'photo' | 'place' | null>(null);
  const [hueEdit, setHueEdit] = useState<string | null>(null);
  // A scene somebody sent (docs/MODES.md "Share"). The link's part is read once and taken out of the address.
  const [shared, setShared] = useState(() => readShare(location.hash));
  const [badLink, setBadLink] = useState(() => location.hash.startsWith(SHARE_PREFIX) && !readShare(location.hash));
  const tall = useMediaQuery('(max-width: 479px)');

  // Before the plate's own step into the history (a later effect), so no Back ever brings the link's part back.
  useLayoutEffect(() => {
    const read = () => {
      const wanted = location.hash.startsWith(SCENE_PREFIX) ? decodeURIComponent(location.hash.slice(SCENE_PREFIX.length)) : null;
      if (wanted) {
        const made = readyMade().find((r) => r.scene.id === wanted);
        if (made) setKind(made.kind);
        setSought(wanted);
      } else if (location.hash.startsWith(SHARE_PREFIX)) {
        const got = readShare(location.hash);
        if (got) setShared(got);
        setBadLink(!got);
      } else return;
      history.replaceState(history.state, '', location.pathname + location.search);
    };
    read();
    window.addEventListener('hashchange', read);
    return () => window.removeEventListener('hashchange', read);
  }, []);

  // The rooms and zones to pick from. One picked here can be deleted in the Hue app meanwhile: back to the whole home.
  const groups = useMemo(() => (home ? listedGroups(home, prefs) : []), [home, prefs]);
  const group = groups.find((g) => g.id === picked);
  const scope = group?.id ?? null;
  // However the card closes (also by Delete), the next one opens without the last one's fault.
  useEffect(() => { if (!editing) setSaveFailed(false); }, [editing]);
  // Loaded again with the editor open, its step of Back is left over: out with it (lib/home-history.ts).
  useEffect(() => {
    const drop = () => dropCardStep();
    drop();
    window.addEventListener('popstate', drop);
    return () => window.removeEventListener('popstate', drop);
  }, []);

  const ready = useMemo(() => readyMade(prefs.readyScenes), [prefs.readyScenes]);
  const all = useMemo(() => store.scenes, [store, ready, custom]);
  const intended = useMemo(() => (home ? intendedHome(home, pending) : null), [home, pending]);
  const active = useMemo(() => (intended ? activeIn(all, intended, scope, prefs.zones) : null), [intended, all, scope, prefs.zones]);
  const activeName = all.find((s) => s.id === active)?.name;
  // No scene in the whole home: each room may still show one of its own, as the shelf says while you walk there.
  const byRoom = useMemo(() => (intended && !scope && !active ? roomScenes(all, intended) : null), [intended, all, scope, active]);
  // The room chooser scrolls sideways on a phone: its ends fade where there is more, and the room picked is wholly in sight.
  const rowRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!sought || !home) return;
    const at = [...(pageRef.current?.querySelectorAll<HTMLElement>('[data-scene]') ?? [])].find((e) => e.dataset.scene === sought);
    if (!at) return;
    at.scrollIntoView?.({ block: 'center', behavior: 'instant' });
    at.querySelector<HTMLButtonElement>('button.scene-card')?.focus({ preventScroll: true });
    setSought(null);
  }, [sought, home, kind, custom]);
  useEffect(() => {
    const row = rowRef.current, on = row?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!row) return;
    if (on && row.scrollWidth > row.clientWidth) row.scrollTo?.({ left: on.offsetLeft - (row.clientWidth - on.offsetWidth) / 2, behavior: 'instant' });
    markMore(row);
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => markMore(row));
    ro.observe(row);
    return () => ro.disconnect();
  }, [scope, groups.length]);

  const lampIds = useMemo(() => (home ? group?.lightIds ?? home.lights.map((l) => l.id) : []), [home, group]);
  const lamps = home?.lights.filter((l) => lampIds.includes(l.id)) ?? [];
  // Scenes need lamps to act on; without them every card would silently do nothing.
  const hasLights = lamps.length > 0;
  const colourWhy = hasLights && !lamps.some((l) => l.supports.color) ? 'These lamps only do white.' : null;
  const scopeName = group?.name ?? 'Whole home';
  const inHome = home?.hueScenes ?? [];
  const hueScenes = inHome.filter((s) => !scope || s.roomId === scope || s.zoneId === scope);
  const smart = (home?.smartScenes ?? []).filter((s) => !scope || s.roomId === scope || s.zoneId === scope);
  const moving = inHome.filter((s) => s.status === 'dynamic');
  const whereOf = (s: { roomId: string | null; zoneId?: string | null }) =>
    home?.rooms.find((r) => r.id === s.roomId)?.name ?? home?.hueZones?.find((z) => z.id === s.zoneId)?.name ?? 'Zone';
  // The photographs show the room picked here, or the living room for the whole home. A room that is not on the plan has none.
  const photoRoom = useMemo(() => {
    if (!group || !home) return null;
    const first = group.kind === 'room' ? group.id : home.lights.find((l) => group.lightIds.includes(l.id) && l.roomId)?.roomId;
    return (first && matchRooms(layout, home).get(first)?.id) || NOT_ON_PLAN;
  }, [group, layout, home]);
  const ideas = openSuggestions(custom);
  const full = custom.length >= MODE_LIMITS.maxModes;
  const names = () => all.map((s) => s.name);
  const ordered = (list: AppScene[]) => inOrder(list, prefs.sceneOrder[scope ?? 'home'], (s) => s.id);
  const folder = prefs.sceneFolders.find((f) => f.id === folderId);
  const mine = ordered(folder ? all.filter((s) => folder.sceneIds.includes(s.id)) : custom);
  const ofKind = ordered(ready.filter((r) => r.kind === kind).map((r) => r.scene));
  const q = query.trim().toLowerCase();
  const found = q ? all.filter((s) => s.name.toLowerCase().includes(q)) : [];
  const foundHue = q ? hueScenes.filter((s) => s.name.toLowerCase().includes(q)) : [];

  /** Saves a scene, and offers to take the new one away again. */
  const keep = async (scene: AppScene, said: string) => {
    const ok = await store.saveCustomScene(scene);
    if (ok) noteUndo(said, () => void store.deleteCustomScene(scene.id));
    return ok;
  };

  const save = async (draft: ModeDraft) => {
    setSaving(true);
    setSaveFailed(false);
    const scene = sceneFromDraft(draft);
    const ok = editing?.ready
      ? await store.changeReadyScene(scene.id, readyChange(scene)) // Screen Tap when saved, Double Buzz if not
      : await store.saveCustomScene(scene);
    setSaving(false);
    setSaveFailed(!ok);
    if (ok) setEditing(null);
  };

  const change = (s: AppScene) => { if (home) setEditing({ draft: draftFromScene(s, home), saved: true, ready: s.builtIn }); };

  const apply = (s: AppScene) => {
    store.applySceneObject(s, scope);
    noteUndo(s.id === 'off' ? (group ? `${group.name} is off.` : 'All lamps are off.') : `${s.name} is on${group ? ` in ${group.name}` : ''}.`);
  };

  const card = (s: AppScene, about: string, shelf: string[] | null) => {
    // In one room a scene can leave every lamp off: its card says so.
    const shows = home && scope && s.id !== 'off' ? Object.values(sceneTargets(s, home, scope, prefs.zones)) : [];
    const dark = shows.length > 0 && shows.every((t) => !t.on);
    const none = dark && !intendedHome(home!, pending).lights.some((l) => l.on && lampIds.includes(l.id));
    const meta = none ? 'No lamp for it in this room' : dark ? 'The lights in this room go off' : about;
    const partly = byRoom?.on.get(s.id);
    return (
      <div key={s.id} className="scene-cell" data-scene={s.id}>
        <button className="scene-card" aria-pressed={active === s.id} aria-disabled={none || undefined} disabled={!hasLights} onClick={() => { if (!none) apply(s); }}>
          <Photo of={{ kind: 'scene', id: s.id, room: photoRoom }} light={dark ? DARK : s.swatch}><SceneMark scene={s} dark={dark} none={none} /></Photo>
          {active === s.id && <span className="scene-tick" aria-hidden="true"><Check size={18} strokeWidth={3} /></span>}
          <span className="scene-card-text">
            <span className="scene-card-name">{s.name}</span>
            <span className="scene-card-meta">{active === s.id ? <span className="scene-now">Showing now</span> : partly ? <span className="scene-partly">On in {roomList(partly)}</span> : meta}</span>
          </span>
        </button>
        {s.id !== 'off' && home && (
          <button className="btn card-actions scene-menu-key" aria-label={`More for ${s.name}`} onClick={() => setMenu({ id: s.id, shelf })}>
            <Ellipsis size={20} aria-hidden="true" /> More
          </button>
        )}
      </div>
    );
  };

  const aboutOf = (s: AppScene) => {
    if (s.builtIn && prefs.readyScenes[s.id]) return 'Changed by you';
    if (!s.builtIn) return describeMode(s, home);
    const extra = ready.find((r) => r.scene.id === s.id)?.about;
    return extra || (tall ? SHORT[s.id] ?? '' : describeScene(s.id));
  };

  const newOne = (
    <button className={tall ? 'btn scene-new' : 'btn primary scene-new'} disabled={!home || full}
      onClick={() => home && setEditing({ draft: newDraft(home), saved: false })}><Plus size={18} aria-hidden="true" /> New scene</button>
  );
  // The light there is now, as a card like the scenes: its picture is of the room at this moment.
  const nowRoom = photoRoom ?? (layout.rooms.find((r) => r.archetype === 'living_room') ?? layout.rooms[0])?.id ?? NOT_ON_PLAN;
  const keepNow = !full && (
    <button className="scene-card scene-keep" disabled={!hasLights} aria-expanded={naming !== null} onClick={() => setNaming('')}>
      <Photo of={{ kind: 'room', id: nowRoom }}><span className="scene-keep-plus" aria-hidden="true"><Plus size={24} /></span></Photo>
      <span className="scene-card-text">
        <span className="scene-card-name">Keep this light</span>
        <span className="scene-card-meta">{tall ? 'As it is now' : 'Save how the lights are now'}</span>
      </span>
    </button>
  );
  const nameForm = naming !== null && (
    <form className="plate scene-save"
      onSubmit={async (e) => {
        e.preventDefault();
        const name = naming.trim();
        if (!name) return;
        if (await store.saveCustomScene(store.captureScene(name, scope))) setNaming(null);
      }}>
      <input className="input" autoFocus placeholder={`Name this scene for ${scopeName}`} value={naming} onChange={(e) => setNaming(e.target.value)} aria-label="Scene name" maxLength={MODE_LIMITS.nameMax} />
      <button className="btn primary" type="submit" disabled={!naming.trim()}>Save</button>
      <button className="btn ghost" type="button" onClick={() => setNaming(null)}>Cancel</button>
    </form>
  );

  const recall = (s: HueScene) => { void store.recallHueScene(s.id); noteUndo(`${s.name} is on.`); };
  const hueCard = (s: HueScene) => (
    <div key={s.id} className="hue-cell" data-scene={s.id}>
      <button className="scene-card hue-card" onClick={() => recall(s)}>
        <span className="scene-card-text">
          <span className="scene-card-name">{s.name}</span>
          <span className="scene-card-meta">{whereOf(s)}</span>
        </span>
      </button>
      <div className="hue-keys">
        {s.dynamic && (
          <button className="btn" aria-label={`Play ${s.name}`} disabled={s.status === 'dynamic'}
            onClick={() => { void store.recallHueScene(s.id, { action: 'dynamic_palette', speed: s.speed ?? 0.5 }); noteUndo(`${s.name} is moving.`); }}>
            <Play size={18} aria-hidden="true" /> Play
          </button>
        )}
        <button className="btn" aria-label={`Change ${s.name}`} onClick={() => setHueEdit(s.id)}><Pencil size={18} aria-hidden="true" /> Change</button>
        <button className="btn" aria-label={`Make a button for ${s.name}`} onClick={() => setButtonFor({ type: 'hueScene', sceneId: s.id })}><SquarePlus size={18} aria-hidden="true" /> Make a button</button>
      </div>
    </div>
  );

  /** What More does for the scene it was opened on. */
  const open = menu && home ? all.find((s) => s.id === menu.id) : undefined;
  const menuFor = (s: AppScene, shelf: string[] | null) => {
    const h = home!;
    const own = !s.builtIn;
    const settings: Record<string, LightTarget> = Object.fromEntries(h.lights.filter((l) => lampIds.includes(l.id))
      .flatMap((l) => { const t = resolveTarget(s, l, h.rooms.find((r) => r.lightIds.includes(l.id))); return t ? [[l.id, t]] : []; }));
    const was = prefs.readyScenes[s.id];
    const move = (by: -1 | 1) => {
      const next = shelf && reorder(prefs.sceneOrder[scope ?? 'home'] ?? [], shelf, s.id, by);
      return next ? () => void store.prefs.edit(setSceneOrder(scope ?? 'home', next)) : null;
    };
    const mix = () => {
      const lights = mixTargets(settings);
      const next: AppScene = { ...s, lights: { ...s.lights, ...lights } };
      // A ready-made one keeps only what changed, so what it says by kind of room stays for the other rooms.
      const kept = own ? store.saveCustomScene(next) : store.changeReadyScene(s.id, { ...was, swatch: s.swatch, lights: next.lights });
      void kept.then((ok) => {
        if (!ok) return;
        store.applySceneObject(next, scope);
        noteUndo(`${s.name} is mixed up.`, () => { store.undoLamps(); void (own ? store.saveCustomScene(s) : store.changeReadyScene(s.id, was ?? null)); });
      });
    };
    return (
      <SceneMenu
        scene={s}
        onChange={() => change(s)}
        onButton={() => setButtonFor({ type: 'scene', sceneId: s.id, ...(scope ? { groupId: scope } : {}) })}
        onReset={!own && was ? () => void store.changeReadyScene(s.id, null).then((ok) => { if (ok) noteUndo(`${s.name} is as new.`, () => void store.changeReadyScene(s.id, was)); }) : undefined}
        onDelete={own ? () => setDeleting({ id: s.id, name: s.name }) : undefined}
        order={shelf ? { earlier: move(-1), later: move(1) } : undefined}
        copyTo={full ? [] : groups.filter((g) => g.id !== scope && g.lightIds.length > 0)}
        onCopy={(g: Group) => void keep(copyToGroup(s, Object.values(settings), g, names()), `Copied to ${g.name}.`)}
        folders={prefs.sceneFolders}
        onMove={(to) => void store.prefs.edit((p) => ({ ...p, sceneFolders: moveToFolder(p.sceneFolders, s.id, to) }))}
        onNewFolder={(name) => {
          const made = { id: newFolderId(), name, sceneIds: [] };
          void store.prefs.edit((p) => ({ ...p, sceneFolders: moveToFolder(saveFolder(made)(p).sceneFolders, s.id, made.id) }));
        }}
        onMix={canMix(settings) ? mix : null}
        link={shareLink(sharedScene(s, Object.values(settings)), location.origin)}
        onClose={() => setMenu(null)}
      />
    );
  };

  /** A scene made here for the lamps in view; a zone's or a group's says so, so it is listed there. */
  const made = (name: string, swatch: string, lights: Record<string, LightTarget>): AppScene => ({
    id: newDraft(home!).id, name: freeName(name, names()), builtIn: false, swatch, lights,
    ...(group && group.kind !== 'room' ? { groupId: group.id } : {}),
  });
  const tryOut = (scene: AppScene, said: string) => { store.applySceneObject(scene, scope); noteUndo(said); };
  const fromPhoto = (c: PhotoColour[]) => made('Photo colours', c[0]!.hex, photoLights(c, lampIds));
  const fromPlace = (ends: [XY, XY], by: Spread) => made('Colours by place', rgbToHex(xyToRgb(ends[0])), spreadLights(lampIds, layout, ends, by));

  return (
    <div ref={pageRef} className="page scenes-page">
      <div className="page-inner">
        <header className="page-head">
          <div>
            <h1 className="page-title">Scenes</h1>
            <p className="page-sub">{tall ? 'Pick a light you like.' : `Pick one, and all the lights in ${scope ? scopeName : 'your home'} change.`}</p>
            <p className="page-sub mode-now" role="status">{!hasLights ? '' : activeName ? `Showing now: ${activeName}` : (byRoom && roomScenesText(byRoom, all)) || 'These lights are your own mix'}</p>
          </div>
          {newOne}
        </header>

        <div className="scope-picker" role="group" aria-label="Apply scenes to">
          <div className="scope-row" ref={rowRef} onScroll={(e) => markMore(e.currentTarget)}>
            <button className="chip" aria-pressed={!scope} onClick={() => setScope(null)}>Whole home</button>
            {groups.map((g) => (
              <button key={g.id} className="chip" aria-pressed={scope === g.id} onClick={() => setScope(g.id)}>{g.name}</button>
            ))}
          </div>
        </div>

        {status === 'unlinked' ? <ConnectHue what="and use scenes" />
          : !home ? <div className="empty">Loading your lights…</div>
          : !hasLights && <NoLamps room={!!scope} />}

        {badLink && <p className="notice warn" role="alert">That link does not work. Ask for a new one.</p>}

        {moving.map((s) => (
          <Playing key={s.id} scene={s}
            onSpeed={(speed) => { void store.recallHueScene(s.id, { action: 'dynamic_palette', speed }); noteUndo(`${s.name} is moving.`); }}
            onStop={() => { void store.recallHueScene(s.id, { action: 'active' }); noteUndo(`${s.name} stopped moving.`); }} />
        ))}

        <ShortcutTiles where="scenes" />

        <MoodBox groupId={scope ?? undefined} />

        {home && (
          <div className="scene-tools">
            <label className="scene-find">
              <Search size={18} aria-hidden="true" />
              <input className="input" type="search" aria-label="Find a scene" placeholder="Find a scene" value={query} onChange={(e) => setQuery(e.target.value)} />
            </label>
            <button className="btn" disabled={full || !hasLights || !!colourWhy} aria-describedby={colourWhy ? 'scene-white-why' : undefined} onClick={() => setMaking('photo')}>
              <Images size={18} aria-hidden="true" /> New from a photo
            </button>
            <button className="btn" disabled={full || !hasLights || !!colourWhy} aria-describedby={colourWhy ? 'scene-white-why' : undefined} onClick={() => setMaking('place')}>
              <MoveHorizontal size={18} aria-hidden="true" /> Spread by place
            </button>
            {colourWhy && <p className="light-why" id="scene-white-why">{colourWhy}</p>}
          </div>
        )}

        {q ? (
          <section className="section" aria-labelledby="found-scenes">
            <div className="section-head"><div><h2 className="section-title" id="found-scenes">Found</h2></div></div>
            {!found.length && !foundHue.length && <p className="section-sub" role="status">No scene has that name.</p>}
            <div className="scene-grid">{found.map((s) => card(s, aboutOf(s), null))}{foundHue.map(hueCard)}</div>
          </section>
        ) : (
          <>
            {(custom.length > 0 || prefs.sceneFolders.length > 0) && (
              <section className="section" aria-labelledby="your-modes">
                <div className="section-head">
                  <div>
                    <h2 className="section-title" id="your-modes">Your scenes</h2>
                    <p className="section-sub">Pick one to use it. “More” changes it.</p>
                  </div>
                </div>
                <Folders folders={prefs.sceneFolders} picked={folderId} onPick={setFolder}
                  onSave={(f) => void store.prefs.edit(saveFolder(f))}
                  onRemove={(f) => void store.prefs.edit(removeFolder(f.id)).then((ok) => { if (ok) noteUndo('Folder deleted.', () => void store.prefs.edit(saveFolder(f))); })} />
                <div className="scene-grid">{mine.map((s) => card(s, aboutOf(s), mine.map((x) => x.id)))}</div>
                {folder && !mine.length && <p className="section-sub">Nothing in here yet. Press More on a scene, then Move to folder.</p>}
                {full && <p className="section-sub">You have {MODE_LIMITS.maxModes} scenes, the most Lumen keeps. Delete one to make a new one.</p>}
              </section>
            )}

            <ReadyScenes kind={kind} onKind={setKind} after={nameForm}>
              {ofKind.map((s) => card(s, aboutOf(s), ofKind.map((x) => x.id)))}
              {home && kind === 'Every day' && keepNow}
            </ReadyScenes>

            {(mode === 'hue' || inHome.length > 0) && !!home && (
              <section className="section" aria-labelledby="hue-scenes">
                <div className="section-head">
                  <div>
                    <h2 className="section-title" id="hue-scenes">From the Hue app</h2>
                    <p className="section-sub">Scenes saved on your bridge{scope ? ` for ${scopeName}` : ''}.</p>
                  </div>
                </div>
                {smart.map((s) => (
                  <button key={s.id} type="button" className="plate hue-timed" role="switch" aria-checked={s.active} aria-label={`${s.name}, ${whereOf(s)}`}
                    onClick={() => { void store.rooms.setSmartScene(s.id, !s.active).then((ok) => { if (ok) noteUndo(`${s.name} is ${s.active ? 'off' : 'on'}.`, () => void store.rooms.setSmartScene(s.id, s.active)); }); }}>
                    <span className="hue-timed-words"><strong>{s.name}</strong><span>{whereOf(s)}. Changes through the day.</span></span>
                    <span className="switch" aria-hidden="true" data-on={s.active} />
                  </button>
                ))}
                {hueScenes.length === 0 ? <p className="section-sub">No Hue scenes {scope ? 'in this room' : 'yet'}.</p> : (
                  <div className="scene-grid">{hueScenes.map(hueCard)}</div>
                )}
              </section>
            )}

            {ideas.length > 0 && home && !full && (
              <section className="section" aria-labelledby="mode-ideas">
                <div className="section-head">
                  <div>
                    <h2 className="section-title" id="mode-ideas">Ideas</h2>
                    <p className="section-sub">Add one you like. Then you can change it.</p>
                  </div>
                </div>
                <div className="scene-grid">
                  {ideas.map((idea) => (
                    <button key={idea.key} className="scene-card idea-card" disabled={adding !== null} aria-label={`Add ${idea.name}`}
                      onClick={async () => {
                        setAdding(idea.key);
                        await store.saveCustomScene(suggestionScene(idea, home, layout));
                        setAdding(null);
                      }}>
                      <Photo of={{ kind: 'idea', id: idea.key, room: photoRoom }} light={suggestionScene(idea, home, layout).swatch} />
                      <span className="scene-card-text">
                        <span className="scene-card-name">{idea.name}</span>
                        <span className="scene-card-meta">{idea.about}</span>
                      </span>
                      <span className="btn idea-add" aria-hidden="true"><Plus size={18} /> {adding === idea.key ? 'Adding…' : 'Add'}</span>
                    </button>
                  ))}
                </div>
              </section>
            )}
          </>
        )}

        {open && menuFor(open, menu!.shelf)}

        {making === 'photo' && home && (
          <FromPhoto onClose={() => setMaking(null)}
            onTry={(c) => tryOut(fromPhoto(c), 'The photo colours are on.')}
            onKeep={async (c) => { if (await keep(fromPhoto(c), 'Scene saved.')) setMaking(null); }} />
        )}
        {making === 'place' && home && (
          <Placed why={(by) => spreadWhy(lampIds, layout, by)} onClose={() => setMaking(null)}
            onTry={(ends, by) => tryOut(fromPlace(ends, by), 'The new colours are on.')}
            onKeep={async (ends, by) => { if (await keep(fromPlace(ends, by), 'Scene saved.')) setMaking(null); }} />
        )}
        {shared && (
          <SharedSheet shared={shared} ready={hasLights} why={hasLights && full ? `You have ${MODE_LIMITS.maxModes} scenes. Delete one to keep this.` : null}
            onClose={() => setShared(null)}
            onTry={() => tryOut(fromShared(shared, lampIds, newDraft(home!).id), `${shared.name} is on.`)}
            onKeep={async () => { if (!full && await keep({ ...fromShared(shared, lampIds, newDraft(home!).id, freeName(shared.name, names())), ...(group && group.kind !== 'room' ? { groupId: group.id } : {}) }, 'Scene saved.')) setShared(null); }} />
        )}
        {hueEdit && <HueSceneEditor sceneId={hueEdit} onClose={() => setHueEdit(null)} />}
        {buttonFor && (
          <SheetOver label="Make a button" onClose={() => setButtonFor(null)}>
            <KeepSheet action={buttonFor} onClose={() => setButtonFor(null)} />
          </SheetOver>
        )}

        {editing && home && (
          <ModeEditor
            key={editing.draft.id} // a duplicate opens as itself, not on top of the original's draft
            home={home} initial={editing.draft} saved={editing.saved} ready={editing.ready} busy={saving}
            onClose={() => { if (!saving) setEditing(null); }}
            error={saveFailed ? message ?? 'Lumen couldn’t save it. Try again.' : null}
            onSave={save}
            onTry={(d) => store.applySceneObject(sceneFromDraft(d), null)}
            onDuplicate={async (d) => {
              setSaving(true);
              const copy = duplicateScene(sceneFromDraft(d), store.scenes.map((x) => x.name));
              const ok = await store.saveCustomScene(copy);
              setSaving(false);
              setSaveFailed(!ok);
              if (ok) setEditing({ draft: draftFromScene(copy, home), saved: true });
            }}
            onDelete={() => setDeleting({ id: editing.draft.id, name: editing.draft.name })}
          />
        )}

        {deleting && (
          <ConfirmDialog
            title={`Delete the scene “${deleting.name}”?`}
            confirmLabel="Delete"
            busy={deleteBusy}
            error={deleteFailed ? 'Lumen couldn’t delete it. Check your internet and try again.' : null}
            onCancel={() => { if (!deleteBusy) { setDeleting(null); setDeleteFailed(false); } }}
            onConfirm={async () => {
              setDeleteBusy(true);
              const ok = await store.deleteCustomScene(deleting.id); // Screen Tap when done, Double Buzz if it fails
              setDeleteBusy(false);
              setDeleteFailed(!ok);
              if (ok) { setDeleting(null); setEditing(null); }
            }}
          >
            <p>You can't get it back.</p>
          </ConfirmDialog>
        )}
      </div>
    </div>
  );
}

/** The same in a few words: one line on a phone's card, so the pictures below come into sight. */
const SHORT: Record<string, string> = {
  reading: 'Bright, for a book', work: 'Clear, for homework', movie: 'Nearly dark', evening: 'Soft and golden', dinner: 'Golden and cosy', night: 'A tiny light', off: 'All lights go out',
};

function describeScene(id: string) {
  return ({
    reading: 'Bright light for a book',
    work: 'Cool, clear light for homework',
    movie: 'Nearly dark, like a cinema',
    evening: 'Soft golden light in every room',
    dinner: 'Golden light over the table',
    night: 'A tiny light to find your way',
    off: 'Every light goes out',
  } as Record<string, string>)[id] ?? '';
}
