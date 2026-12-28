/**
 * Tell me a mood (docs/MOOD.md): say how it should feel, Lumen asks Claude for an idea (`store.mood`), and nothing
 * changes until Try it or Keep it. `groupId` absent: the whole home.
 */
import { AlarmClock, BookOpen, Moon, PartyPopper, Play, Sofa, Star, Timer, X } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { MODE_LIMITS, MOOD_LIMITS, type GroupId } from '../../../../shared/contract';
import {
  clockWords, ideaAutomation, ideaDots, ideaScene, keptWords, MOOD_EXAMPLES, NOT_CONNECTED_TEXT, NO_IDEA_TEXT,
} from '../../lib/mood';
import { inRoomsTimer, type Of } from '../../lib/automations';
import { playSound } from '../../lib/sound';
import { RunningTimers } from '../automations/Timer';
import { useApp, useAppStore } from '../context';
import { Opal, useGlow } from '../parts/lamp';
import { noteUndo } from '../undo-note';

const PICTURES = { Cosy: Sofa, Homework: BookOpen, Party: PartyPopper, Sleepy: Moon } as const;
/** After this long it says it is still at it, and can be stopped. */
export const MOOD_STILL_MS = 20_000;
const NO_LAMPS_TEXT = 'There are no lamps there.';
const FULL_TEXT = `You have ${MODE_LIMITS.maxModes} scenes. Delete one first.`;

export function MoodBox({ groupId }: { groupId?: GroupId }) {
  const store = useAppStore();
  const home = useApp((s) => s.home);
  const job = useApp((s) => s.mood);
  const custom = useApp((s) => s.customScenes);
  const demo = useApp((s) => s.mode === 'demo'); // the pretend idea is made here: nothing is sent
  const glow = useGlow();
  const [text, setText] = useState('');
  const [asking, setAsking] = useState(false);
  const [keeping, setKeeping] = useState(false);
  const [kept, setKept] = useState('');
  /** The countdown Start began: it is shown with its Stop. */
  const [counting, setCounting] = useState<string | null>(null);
  const [off, setOff] = useState(false);
  const [still, setStill] = useState(false);
  const asks = useRef(0);
  const working = asking || job?.status === 'queued' || job?.status === 'running';
  useEffect(() => {
    if (!working) return;
    const t = setTimeout(() => setStill(true), MOOD_STILL_MS);
    return () => { clearTimeout(t); setStill(false); };
  }, [working]);
  const here = useRef(true);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  if (!home) return null; // the page says why: still loading, or Hue is not connected

  const noLamps = !(groupId ? store.group(groupId)?.lightIds.length : home.lights.length);
  const notConnected = off || job?.error?.code === 'ai_not_connected';
  const why = notConnected ? NOT_CONNECTED_TEXT : noLamps ? NO_LAMPS_TEXT : null;
  const busy = working;
  const done = !busy && job?.status === 'done' ? job : null;

  const ask = async (words: string) => {
    if (!words.trim() || busy || why) return;
    store.mood.clear();
    setKept('');
    setCounting(null);
    setAsking(true);
    const n = ++asks.current;
    const got = await store.mood.ask(words.trim(), groupId);
    // Stopped, and maybe asked again since: that one is not this one's to end.
    if (!here.current || n !== asks.current) return;
    setAsking(false);
    // The store has said what went wrong; only "no AI" also stops the box.
    if (!got && store.get().message === NOT_CONNECTED_TEXT) setOff(true);
    if (got?.status === 'failed') playSound('error');
  };
  // Return in the field is Go.
  const onKey = (e: KeyboardEvent) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); void ask(text); } };

  const stop = () => { asks.current++; store.mood.clear(); setAsking(false); };

  const scene = ideaScene(done);
  const automation = ideaAutomation(done);
  const full = !!scene && custom.length >= MODE_LIMITS.maxModes && !custom.some((s) => s.id === scene.id);
  const room = done?.groupId ? store.group(done.groupId)?.name : null;

  const tryIt = () => {
    if (!scene) return;
    const before = store.get().lampUndo;
    store.applySceneObject(scene, scene.groupId ?? null);
    if (store.get().lampUndo !== before) noteUndo(`${scene.name} is on.`);
  };
  const timer = automation?.kind === 'timer' ? automation : null;
  /** A countdown that is only saved never runs and shows nowhere: it is started. Its id, or null when that failed. */
  const start = async (a: Of<'timer'>) => {
    if (!store.get().automations) await store.automations.load();
    const next = inRoomsTimer(store.get().automations?.automations ?? [], a);
    return (await store.automations.startTimer(next)) ? next.id : null;
  };
  const keep = async () => {
    setKeeping(true);
    let ok = true;
    let started: string | null = null;
    if (scene) ok = await store.saveCustomScene(scene);
    if (ok && timer) ok = !!(started = await start(timer));
    else if (ok && automation) ok = await store.automations.save(automation);
    if (!here.current) return;
    setKeeping(false);
    if (!ok) return;
    store.mood.clear();
    setCounting(started);
    setKept(keptWords(!!scene, !!automation && !timer, !!timer));
  };

  return (
    <section className="section mood" aria-labelledby="mood-title">
      <h2 className="mood-title" id="mood-title">Tell me a mood</h2>
      <div className="plate mood-plate">
        <div className="mood-ask">
          <input className="input" aria-labelledby="mood-title" aria-describedby={why ? 'mood-why' : undefined} enterKeyHint="go"
            placeholder="Like: cosy for a film" maxLength={MOOD_LIMITS.textMax} value={text} disabled={!!why}
            onKeyDown={onKey} onChange={(e) => setText(e.target.value)} />
          <button className={done ? 'btn mood-go' : 'btn primary mood-go'} type="button" disabled={!!why || busy || !text.trim()} aria-describedby={why ? 'mood-why' : undefined} onClick={() => void ask(text)}>Go</button>
        </div>
        {!demo && <p className="light-why mood-ai">An AI reads your words and the names of your rooms and lamps.</p>}
        <div className="mood-examples" role="group" aria-label="Examples">
          {MOOD_EXAMPLES.map((word) => {
            const Picture = PICTURES[word];
            return (
              <button key={word} type="button" className="chip mood-example" disabled={!!why || busy} aria-describedby={why ? 'mood-why' : undefined}
                onClick={() => { setText(word); void ask(word); }}>
                <Picture size={22} aria-hidden="true" /><span>{word}</span>
              </button>
            );
          })}
        </div>

        {why && <p className="mood-why" id="mood-why">{why}</p>}
        <p className="mood-status" role="status">{busy ? (still ? 'Still thinking…' : 'Thinking…') : kept}</p>
        {busy && still && <button type="button" className="btn mood-stop" onClick={stop}><X size={18} aria-hidden="true" /> Stop</button>}
        {counting && <RunningTimers id={counting} />}
        {!busy && job?.status === 'failed' && !notConnected && <p className="mood-answer mood-say" role="alert">{job.error?.message || NO_IDEA_TEXT}</p>}

        {done?.result && (
          <div className="mood-answer" role="group" aria-label="The idea">
            <p className="mood-say" role="status">{done.result.say || 'Here is an idea.'}</p>
            {scene && (
              <p className="mood-what">
                <span className="mood-dots">{ideaDots(scene).map((t, i) => <Opal key={i} on glow={glow({ xy: t.xy, mirek: t.mirek, brightness: t.brightness ?? 100 })} />)}</span>
                <span>{scene.name}{room ? ` · ${room}` : ''}</span>
              </p>
            )}
            {automation && (
              <p className="mood-what">
                <AlarmClock size={20} aria-hidden="true" />
                <span>{clockWords(automation)}{!scene && room ? ` · ${room}` : ''}</span>
              </p>
            )}
            <div className="mood-keys" data-try={!!scene}>
              {scene && <button type="button" className="btn primary mood-try" onClick={tryIt}><Play size={18} aria-hidden="true" /> Try it</button>}
              <button type="button" className={scene ? 'btn' : 'btn primary'} disabled={full || keeping} aria-describedby={full ? 'mood-full' : undefined} onClick={() => void keep()}>
                {timer ? <><Timer size={18} aria-hidden="true" /> {scene ? 'Keep and start' : 'Start'}</> : <><Star size={18} aria-hidden="true" /> Keep it</>}
              </button>
              <button type="button" className="btn" disabled={keeping} onClick={() => store.mood.clear()}><X size={18} aria-hidden="true" /> No thanks</button>
            </div>
            {full && <p className="mood-why" id="mood-full">{FULL_TEXT}</p>}
          </div>
        )}
      </div>
    </section>
  );
}
