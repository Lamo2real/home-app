/**
 * Settings → Your building (docs/BUILDING.md "Settings → Your building"): find the building on the map, its floors
 * and yours, place and turn the home in it, save or remove it, and what Lumen opens on. The rules are in lib/building.
 */
import { AlertTriangle, ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Building2, Minus, Plus, RotateCcw, RotateCw, Search, Trash2, Undo2 } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import type { Building } from '../../../../shared/contract';
import { BUILDING_LIMITS } from '../../../../shared/contract';
import {
  BuildingSearchError, buildingFrom, DEFAULT_LEVELS, floorWords, homeMiddle, levelsOf, MOVE_STEP_M, moveHome,
  outlineSize, readStartView, TURN_STEP_DEG, turnHome, turnStep, writeStartView, type BuildingCandidate, type StartView,
} from '../../lib/building';
import { playSound } from '../../lib/sound';
import { BuildingMap } from '../BuildingMap';
import { deviceWord } from '../LocationSettings';
import { navigate, useApp, useAppStore } from '../context';
import { ConfirmDialog } from './ConfirmDialog';
import { useHeading } from './headings';
import { PlaceFile } from './PlaceFile';
import { settingsPath } from './routes';
import { StreetAround } from './StreetAround';

type Draft = { building: Building; northDeg: number; pickedId: string | null; levelsKnown: boolean };

/** What to tell the owner when Find my building could not ask the map. */
export function buildingSearchErrorText(e: unknown): string {
  return e instanceof BuildingSearchError && e.kind === 'offline'
    ? 'You seem to be offline. Connect to the internet and try again.'
    : 'Lumen couldn’t reach the building map. Check the internet and try again.';
}

/** "Building 1 · 6 floors · about 24 × 12 m", or its name from the map. */
export function candidateLabel(c: BuildingCandidate, i: number): string {
  const [long, short] = outlineSize(c.ring);
  const levels = levelsOf(c);
  return [c.name ?? `Building ${i + 1}`, levels ? `${levels} ${levels === 1 ? 'floor' : 'floors'}` : null, `about ${Math.round(long)} × ${Math.round(short)} m`]
    .filter(Boolean).join(' · ');
}

function Stepper({ label, value, min, max, words, onChange }: { label: string; value: number; min: number; max: number; words: string; onChange: (v: number) => void }) {
  const id = useId();
  return (
    <div className="bset-stepper" role="group" aria-labelledby={id}>
      <span className="set-label" id={id}>{label}</span>
      <div className="bset-stepper-row">
        <button type="button" className="btn icon" aria-label={`${label}: one less`} disabled={value <= min} onClick={() => onChange(value - 1)}><Minus size={18} /></button>
        <output className="bset-value num" aria-live="polite">{words}</output>
        <button type="button" className="btn icon" aria-label={`${label}: one more`} disabled={value >= max} onClick={() => onChange(value + 1)}><Plus size={18} /></button>
      </div>
    </div>
  );
}

/**
 * Settings → Your building (docs/BUILDING.md "Settings → Your building"): find the building on a map, say how
 * many floors it has and which one the home is on, put the home in its place, and save. Nothing is kept until
 * Save my building; the map is asked only when Find my building or Find the street around my home is pressed.
 */
export function BuildingScreen() {
  const H = useHeading();
  const store = useAppStore();
  const site = useApp((s) => s.layout.site);
  const saved = useApp((s) => s.layout.building);
  const rooms = useApp((s) => s.layout.rooms);
  const mode = useApp((s) => s.mode);
  const id = useId();
  const [candidates, setCandidates] = useState<BuildingCandidate[] | null>(null);
  const [search, setSearch] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  const [draft, setDraft] = useState<Draft | null>(saved && site ? { building: saved, northDeg: site.northDeg, pickedId: null, levelsKnown: true } : null);
  const [done, setDone] = useState<'saved' | 'removed' | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [start, setStart] = useState<StartView>(readStartView);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  // The saved building changed elsewhere (Undo, another device): start again from it.
  useEffect(() => {
    if (saved && site) setDraft((d) => ({ building: saved, northDeg: site.northDeg, pickedId: d?.pickedId ?? null, levelsKnown: d?.levelsKnown ?? true }));
    else if (!saved) setDraft(null);
    // Only when the saved building changes; `site` is read with it.
  }, [saved]);

  if (!site) {
    return (<>
      <section className="panel set-card" aria-labelledby={`${id}-h`}>
        <H className="section-title" id={`${id}-h`}>First, where is your home?</H>
        <p className="set-help">Lumen finds your building from your home’s place on the map. Set it in Sun and weather, then come back.</p>
        <div className="set-actions"><button className="btn primary" onClick={() => navigate(settingsPath('sun'))}>Go to Sun and weather</button></div>
      </section>
      <PlaceFile />
    </>);
  }

  const middle = homeMiddle(rooms);
  const pick = (c: BuildingCandidate) => {
    const levels = levelsOf(c);
    const n = levels ?? DEFAULT_LEVELS;
    setDraft({
      building: buildingFrom(c, { northDeg: draft?.northDeg ?? site.northDeg, at: middle, levels: n, floor: draft?.building.floor ?? 0 }),
      northDeg: draft?.northDeg ?? site.northDeg, pickedId: c.osmId, levelsKnown: levels !== null,
    });
    setDone(null);
  };

  const find = async () => {
    setSearch({ busy: true, error: null });
    try {
      const found = await store.provider.findBuildings(site);
      if (!alive.current) return;
      setCandidates(found);
      if (!found.length) {
        playSound('error');
        setSearch({ busy: false, error: 'No buildings were found right here. Check that the pin in Sun and weather sits on your building.' });
        return;
      }
      setSearch({ busy: false, error: null });
      // Asked again for the saved building: keep how it was placed, only mark it on the map.
      const kept = saved?.osmId ? found.find((c) => c.osmId === saved.osmId) : undefined;
      if (kept) setDraft((d) => (d ? { ...d, pickedId: kept.osmId } : d));
      else pick(found[0]!);
    } catch (e) {
      if (!alive.current) return;
      playSound('error');
      setSearch({ busy: false, error: buildingSearchErrorText(e) });
    }
  };

  const edit = (f: (d: Draft) => Draft) => { setDraft((d) => (d ? f(d) : d)); setDone(null); };
  const setLevels = (levels: number) => edit((d) => ({ ...d, building: { ...d.building, levels, floor: Math.min(d.building.floor, levels - 1) } }));
  const setFloor = (floor: number) => edit((d) => ({ ...d, building: { ...d.building, floor } }));
  const move = (east: number, north: number) => edit((d) => ({ ...d, building: moveHome(d.building, d.northDeg, east, north) }));
  const turnBy = (deg: number) => edit((d) => ({ ...d, ...turnHome(d.building, d.northDeg, turnStep(d.building, deg), middle) }));
  const dirty = !!draft && (!saved || JSON.stringify(draft.building) !== JSON.stringify(saved) || draft.northDeg !== site.northDeg);

  const save = () => {
    if (!draft) return;
    store.setBuilding(draft.building, draft.northDeg);
    playSound('success');
    setDone('saved');
  };
  const chooseStart = (v: StartView) => { writeStartView(v); setStart(v); playSound('success'); };

  return (
    <>
      <p className="set-lead">Lumen can show the real building your home is in, and fly you into your home from outside.</p>
      <section className="panel set-card bset" aria-labelledby={`${id}-h`}>
        <H className="section-title" id={`${id}-h`}>Which building is yours?</H>
        <BuildingMap
          site={site} candidates={candidates} pickedId={draft?.pickedId ?? null} draft={draft} rooms={rooms} photo={mode !== 'demo'}
          onPick={(osmId) => { const c = candidates?.find((x) => x.osmId === osmId); if (c) pick(c); }}
          onMoveHome={move}
        />
        <div className="set-actions">
          <button className="btn primary" onClick={() => void find()} disabled={search.busy}>
            <Search size={16} aria-hidden="true" /> {search.busy ? 'Looking…' : candidates || saved ? 'Find my building again' : 'Find my building'}
          </button>
        </div>
        {search.error && <p className="notice warn" role="alert"><AlertTriangle size={16} /><span>{search.error}</span></p>}
        {candidates && candidates.length > 1 && (
          <ul className="bset-list" aria-label="Buildings found">
            {candidates.map((c, i) => (
              <li key={c.osmId}>
                <button className="loc-result" aria-pressed={draft?.pickedId === c.osmId} onClick={() => pick(c)}>
                  <Building2 size={18} aria-hidden="true" />
                  <span className="loc-result-text"><span className="loc-result-title">{candidateLabel(c, i)}</span></span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {draft && (
        <section className="panel set-card bset" aria-labelledby={`${id}-floors`}>
          <H className="section-title" id={`${id}-floors`}>Floors</H>
          <Stepper label="How many floors does the building have?" value={draft.building.levels} min={1} max={BUILDING_LIMITS.maxLevels}
            words={String(draft.building.levels)} onChange={setLevels} />
          {!draft.levelsKnown && <p className="set-help">The map doesn’t say. Count the floors and set it here.</p>}
          <Stepper label="Which floor is your home on?" value={draft.building.floor} min={0} max={draft.building.levels - 1}
            words={floorWords(draft.building.floor)} onChange={setFloor} />

          <H className="section-title" id={`${id}-place`}>Put your home in its place</H>
          <p className="set-help">Drag your home on the map, or use these buttons, until it sits where it really is in the building.</p>
          <div className="bset-pad" role="group" aria-labelledby={`${id}-place`}>
            <button type="button" className="btn icon" aria-label="Move my home north" onClick={() => move(0, MOVE_STEP_M)}><ArrowUp size={18} /></button>
            <button type="button" className="btn icon" aria-label="Move my home west" onClick={() => move(-MOVE_STEP_M, 0)}><ArrowLeft size={18} /></button>
            <button type="button" className="btn icon" aria-label="Move my home east" onClick={() => move(MOVE_STEP_M, 0)}><ArrowRight size={18} /></button>
            <button type="button" className="btn icon" aria-label="Move my home south" onClick={() => move(0, -MOVE_STEP_M)}><ArrowDown size={18} /></button>
          </div>
          <div className="set-actions">
            <button type="button" className="btn" onClick={() => turnBy(-TURN_STEP_DEG)}><RotateCcw size={16} aria-hidden="true" /> Turn left</button>
            <button type="button" className="btn" onClick={() => turnBy(TURN_STEP_DEG)}><RotateCw size={16} aria-hidden="true" /> Turn right</button>
          </div>

          <div className="set-actions">
            <button className="btn primary" onClick={save} disabled={!dirty}>Save my building</button>
            {saved && <button className="btn ghost danger" onClick={() => setConfirm(true)}><Trash2 size={16} /> Remove the building…</button>}
          </div>
          {done === 'saved' && !dirty && (
            <p className="loc-done" role="status">
              <span>Saved. Your home now opens on the whole building.</span>
              <button className="btn small" onClick={() => navigate('/')}>See it</button>
            </p>
          )}
        </section>
      )}
      {done === 'removed' && !saved && (
        <p className="loc-removed" role="status">
          <span>Lumen forgot your building.</span>
          <button className="btn small" onClick={() => store.undoLayout()}><Undo2 size={14} /> Undo</button>
        </p>
      )}

      {saved && (
        <section className="panel set-card bset" aria-labelledby={`${id}-start`}>
          <H className="section-title" id={`${id}-start`}>When Lumen opens, show</H>
          <div className="segmented choice-seg" role="group" aria-labelledby={`${id}-start`}>
            <button type="button" className="seg" aria-pressed={start === 'building'} onClick={() => chooseStart('building')}>The whole building</button>
            <button type="button" className="seg" aria-pressed={start === 'home'} onClick={() => chooseStart('home')}>Just my home</button>
          </div>
          <p className="set-help">Only on this {deviceWord()}.</p>
        </section>
      )}

      <StreetAround />
      <PlaceFile />

      {confirm && (
        <ConfirmDialog
          title="Remove your building?"
          cancelLabel="Keep"
          confirmLabel="Yes, remove it"
          onCancel={() => setConfirm(false)}
          onConfirm={() => { setConfirm(false); store.setBuilding(null); playSound('success'); setDone('removed'); setCandidates(null); }}
        >
          <p>Your home opens on itself again, on every device. You can undo this right after.</p>
        </ConfirmDialog>
      )}
    </>
  );
}
