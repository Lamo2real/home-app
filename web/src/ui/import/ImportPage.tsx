import { ArrowLeft, Camera, Check, CircleAlert, FileImage, Info, Ruler, Undo2 } from 'lucide-react';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import type { RoomArchetype } from '../../../../shared/contract';
import { ARCHETYPES } from '../../lib/catalog';
import { afterFile, afterPicture, afterRead, afterScale } from '../../lib/import-flow';
import { ACCEPT, fileKind, MAX_PDF_PAGES, openPdf, pdfPage, pdfThumbs, reencodeImage, reencodeSvg, type PdfDoc } from '../../lib/import-image';
import { applyRoomFill, planToLayout, replaceRoomFill, roomHasFill, type ReviewItem } from '../../lib/import-merge';
import { cmPerPx, defaultLine, lineFromPlan, pageForRead, parseCm, rescalePlan, scaleBody, scaleProblem, scaleSummary, setProposedWallLength, type ScaleLine } from '../../lib/import-scale';
import { CmField } from '../plan/fields';
import { centredOffset, forgetBackup, keepBackup, keepLocalUnderlay, setUnderlayPrefs, useImportState } from '../../lib/import-store';
import {
  importApiFor, importErrorText, isNoScan, outOfReads, outOfReadsText, scanKeeper, waitForJob,
  type ImportApi, type ImportInfo, type Job, type KeepPhoto, type PlanResult, type RoomResult, type UploadKind,
} from '../../lib/layoutImport';
import { openingRefs, roomReadBody, type OpeningRef } from '../../lib/room-check';
import { errorCode, hasCode } from '../../providers/types';
import { keepFromTour } from '../../lib/room-photos';
import { MAX_SHOTS_PER_ROOM, photoSignature, PHOTOS_PER_ROOM_READ, planRoomTour, planTour, roomWord, withExtras, type RoomShots, type Shot } from '../../lib/shot-planner';
import { playSound } from '../../lib/sound';
import { navigate, useApp, useAppStore } from '../context';
import { ProposalCanvas, ScaleCanvas, type Picture, type ProposalPick } from './PlanImage';
import { PhotoTour } from './PhoneTour';
import { newReviewMemo, ReviewStep } from './ReviewStep';
import { useRoomKeeper } from './RoomPhoneDialog';
import type { RoomJob, Taken, TourAt } from './TourStep';

type ProposalStep = { id: 'proposal'; pic: Picture; plan: PlanResult; photoId: string };
type Step =
  | { id: 'start' }
  | { id: 'pages'; doc: PdfDoc; thumbs: string[] }
  // `plan`: a proposal is waiting for its scale (none on the plan, or the owner fixes it). `back`: the proposal to go back to.
  | { id: 'scale'; pic: Picture; plan?: PlanResult; photoId?: string; back?: ProposalStep }
  | { id: 'reading'; pic: Picture }
  | ProposalStep
  | { id: 'applied' }
  | { id: 'tour' }
  | { id: 'filling' }
  | { id: 'review' }
  | { id: 'done' };

const STEP_NO: Record<Step['id'], number> = { start: 1, pages: 1, scale: 1, reading: 2, proposal: 2, applied: 2, tour: 3, filling: 4, review: 4, done: 4 };
const STEP_NAMES = ['Your plan', 'Check it', 'Photos', 'Furniture'];
/** "Retake photos of this room": no plan steps. */
const RETAKE_STEP_NO: Partial<Record<Step['id'], number>> = { tour: 1, filling: 2, review: 2, done: 2 };
const RETAKE_STEP_NAMES = ['Photos', 'Furniture'];

/** The room to retake, from `/plan/import?room=<id>` (docs/LAYOUT-IMPORT.md "Retake one room"); null for the whole flow. */
export function retakeRoomId(search: string): string | null {
  return new URLSearchParams(search).get('room')?.trim() || null;
}

/** A room read started from the room's photos page, `/plan/import?room=<id>&job=<jobId>` (docs/ROOM-PHOTOS.md): no tour, straight to its result. */
function readJobId(search: string): string | null {
  const id = new URLSearchParams(search).get('job')?.trim();
  return id && /^[A-Za-z0-9_-]{1,64}$/.test(id) ? id : null;
}

async function toPicture(file: Blob): Promise<Picture> {
  const r = await reencodeImage(file);
  return { ...r, url: URL.createObjectURL(r.blob) };
}

const asPicture = (r: { blob: Blob; width: number; height: number; pageMm?: [number, number] }): Picture => ({ ...r, url: URL.createObjectURL(r.blob) });

/** True when a drag carries files (not text or a link). */
const dragsFiles = (e: React.DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');

/**
 * Plan → "Use my own floor plan" (docs/LAYOUT-IMPORT.md). Route /plan/import. With `?room=<id>` ("Retake photos
 * of this room", docs/LAYOUT-IMPORT.md "Retake one room"): only that room's photos and furniture, put in its place.
 */
export function ImportPage() {
  const store = useAppStore();
  const layout = useApp((s) => s.layout);
  const ready = useApp((s) => s.status === 'ready');
  const [retakeId] = useState(() => retakeRoomId(location.search));
  const [gotJob] = useState(() => (retakeId ? readJobId(location.search) : null));
  const retakeRoom = retakeId ? layout.rooms.find((r) => r.id === retakeId) ?? null : null;
  const api = useMemo(() => importApiFor(store.provider), [store]);
  const { backup } = useImportState();

  const [info, setInfo] = useState<ImportInfo | null>(null);
  const [infoError, setInfoError] = useState<string | null>(null);
  const [step, setStep] = useState<Step>(() => (gotJob ? { id: 'filling' } : { id: 'start' }));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [line, setLine] = useState<ScaleLine | null>(null);
  const [cmText, setCmText] = useState('');
  const [jobs, setJobs] = useState<Record<string, RoomJob>>(() => (gotJob && retakeId ? { [retakeId]: { status: 'running' } } : {}));
  const [skippedTour, setSkippedTour] = useState(false);
  const [tour, setTour] = useState<RoomShots[]>([]);
  // One scan per tab (sessionStorage), reused across retries and visits: creating one is free, but a new scan per
  // visit used to look like "too many scans". Made again only when the API says it is gone or a scan cap is hit.
  const scans = useMemo(() => (api ? scanKeeper(api) : null), [api]);
  // Photos the review keeps with a room on top of the tour's (Lumen's "take these photos" asks), by room: a room
  // sent again from the tour (its whole set replaced) keeps them, so going back to the photos never loses one.
  const extraKept = useRef(new Map<string, KeepPhoto[]>());
  const keeperApi = useMemo<ImportApi | null>(() => api && {
    ...api,
    addRoomPhotos: async (roomId, scanId, photos) => {
      const rp = await api.addRoomPhotos(roomId, scanId, photos);
      for (const k of photos) photoScans.current.set(k.photoId, scanId);
      extraKept.current.set(roomId, [...(extraKept.current.get(roomId) ?? []), ...photos]);
      return rp;
    },
  }, [api]);
  // Extra photos Lumen asks for in the review go up on this same scan.
  const keeper = useRoomKeeper(keeperApi, scans);
  const abort = useRef<AbortController | null>(null);
  const uid = useId();

  useEffect(() => {
    if (!api) return;
    let live = true;
    api.info().then((i) => { if (live) setInfo(i); }).catch((e) => { if (live) setInfoError(importErrorText(e)); });
    return () => { live = false; abort.current?.abort(); };
  }, [api]);

  // Today's AI reads are used up (from the overview, or a read the API turned away): trace by hand instead.
  const noReads = outOfReads(info);
  const ai = !!api && !!info?.aiConnected && !noReads;
  const resetAt = info?.aiReadsResetAt;
  const errorText = useCallback((e: unknown) => importErrorText(e, { resetAt }), [resetAt]);
  const fail = useCallback((e: unknown) => { setError(errorText(e)); playSound('error'); }, [errorText]);
  const usedUpReads = useCallback(() => setInfo((i) => (i ? { ...i, aiReadsToday: Math.max(i.aiReadsToday, i.limits.aiReadsPerDay) } : i)), []);
  // A read turned away because the AI is not switched on in AWS: from now on the page offers tracing only.
  const aiOff = useCallback(() => setInfo((i) => (i ? { ...i, aiConnected: false } : i)), []);
  // Retake one room: straight to its photos once the AI is known to be on (no plan steps).
  const perRead = info?.limits.photosPerRoomRead ?? PHOTOS_PER_ROOM_READ;
  // Photos of one room, added ones included: what the room keeps (the API's photosPerRoom).
  const perRoom = Math.min(MAX_SHOTS_PER_ROOM, info?.limits.photosPerRoom ?? perRead);
  useEffect(() => {
    if (!retakeId || !ai || step.id !== 'start') return;
    const t = planRoomTour(store.get().layout, retakeId, perRead);
    if (!t.length) return;
    setTour(t);
    setStep({ id: 'tour' });
  }, [retakeId, ai, step.id, store, perRead, layout]);

  // Rooms already drawn (by hand or an earlier import): the photo tour can start without a new plan.
  const haveRooms = useMemo(() => planTour(layout).length > 0, [layout]);

  const ensureScan = useCallback(async () => {
    if (!scans) throw new Error('no api');
    return scans.get();
  }, [scans]);

  /**
   * Runs `fn` on this tab's scan; when the API says that scan is gone (expired) or has taken all the photos it can,
   * once more on a new one. Scans are free, so a full scan never locks the owner out.
   */
  const onScan = useCallback(async <T,>(fn: (scanId: string) => Promise<T>): Promise<T> => {
    const scanId = await ensureScan();
    try { return await fn(scanId); } catch (e) {
      if (!isNoScan(e) && !hasCode(e, 'photo_limit')) throw e;
      scans?.forget(scanId);
      return fn(await ensureScan());
    }
  }, [ensureScan, scans]);

  // A plan picture goes up once per scan, however often it is read (the scan allows 3 plan files).
  const uploadedPlans = useRef(new WeakMap<Picture, { scanId: string; photoId: string }>());
  const uploadTo = useCallback(async (scanId: string, kind: UploadKind, blob: Blob) => {
    if (!api) throw new Error('no api');
    const [ticket] = await api.uploadUrls(scanId, [{ kind, bytes: blob.size }]);
    if (!ticket) throw new Error('No upload link came back. Try again.');
    await api.upload(ticket, blob);
    return ticket.photoId;
  }, [api]);
  // Which scan each room photo went up on: a room is read on its photos' scan, also after a new scan has started.
  const photoScans = useRef(new Map<string, string>());
  const upload = useCallback((kind: UploadKind, blob: Blob) => onScan(async (scanId) => {
    const photoId = await uploadTo(scanId, kind, blob);
    photoScans.current.set(photoId, scanId);
    return photoId;
  }), [onScan, uploadTo]);
  /** The plan picture's id on `scanId`, uploading it the first time. */
  const planOn = useCallback(async (scanId: string, pic: Picture) => {
    const known = uploadedPlans.current.get(pic);
    if (known?.scanId === scanId) return known.photoId;
    const photoId = await uploadTo(scanId, 'plan', pic.blob);
    uploadedPlans.current.set(pic, { scanId, photoId });
    return photoId;
  }, [uploadTo]);
  const planPhotoId = (pic: Picture) => {
    const known = uploadedPlans.current.get(pic);
    return known && known.scanId === scans?.peek() ? known.photoId : undefined;
  };

  // The owner's changes to a proposal. Proposal ids (r1, w1, …) only mean something inside one result, so
  // these start empty for every new proposal: a name typed for the last read's r1 never lands on this one's.
  const [removedRooms, setRemovedRooms] = useState<Set<string>>(new Set());
  const [removedWalls, setRemovedWalls] = useState<Set<string>>(new Set());
  const [names, setNames] = useState<Record<string, string>>({});
  const [types, setTypes] = useState<Record<string, RoomArchetype>>({});
  const [pick, setPick] = useState<ProposalPick>(null);
  const showProposal = (s: Extract<Step, { id: 'proposal' }>) => {
    setRemovedRooms(new Set());
    setRemovedWalls(new Set());
    setNames({});
    setTypes({});
    setPick(null);
    setStep(s);
  };

  // Photos and plan copies are only needed while the flow runs. They go as soon as it reaches the end
  // (also when every room read failed, or rooms were skipped) and when the owner leaves this page.
  // The kept underlay is a separate copy and stays. The 30-day rule removes anything a closed tab left.
  const underlaySaving = useRef<Promise<unknown>>(Promise.resolve());
  const cleanedScan = useRef<string | null>(null);
  const cleanUp = useCallback(() => {
    const id = scans?.peek();
    if (!api || !id || cleanedScan.current === id) return;
    cleanedScan.current = id;
    void underlaySaving.current.finally(() => api.deletePhotos(id, true).catch(() => {}));
  }, [api, scans]);
  useEffect(() => cleanUp, [cleanUp]);
  // The end of a flow: its scan is finished, so the next import in this tab starts a new one.
  useEffect(() => {
    if (step.id !== 'done') return;
    cleanUp();
    scans?.forget(scans.peek());
  }, [step.id, cleanUp, scans]);

  // ----- step 1: the plan picture -----
  const toScale = (pic: Picture, plan?: PlanResult, photoId?: string, back?: ProposalStep) => {
    const start = plan ? lineFromPlan(plan, pic.width, pic.height) : { line: defaultLine(pic.width, pic.height), cmText: '' };
    setLine(start.line);
    setCmText(start.cmText);
    setStep({ id: 'scale', pic, ...(plan ? { plan } : {}), ...(photoId ? { photoId } : {}), ...(back ? { back } : {}) });
  };

  /** The picture is ready: Lumen reads it now (the scale comes from the plan), or, without the AI, the owner sets the scale to trace. */
  const gotPicture = (pic: Picture) => {
    playSound('success');
    if (afterPicture(ai) === 'reading') void read(pic);
    else toScale(pic);
  };

  const onPlanFile = async (file: File | undefined) => {
    setError(null);
    if (!file) return;
    const kind = fileKind(file);
    if (kind === 'other') { setError('That is not a picture. Add a photo, a screenshot, a PDF or an SVG of your floor plan.'); playSound('error'); return; }
    setBusy(true);
    try {
      if (kind === 'pdf') {
        const doc = await openPdf(file);
        if (afterFile(doc.pages) === 'pages') {
          try {
            const thumbs = (await pdfThumbs(doc)).map((b) => URL.createObjectURL(b));
            setStep({ id: 'pages', doc, thumbs });
          } catch (e) { doc.close(); throw e; }
          return;
        }
        try { gotPicture(asPicture(await pdfPage(doc, 1))); } finally { doc.close(); }
        return;
      }
      gotPicture(kind === 'svg' ? asPicture(await reencodeSvg(file)) : await toPicture(file));
    } catch (e) { fail(e); } finally { setBusy(false); }
  };

  const onPage = async (s: Extract<Step, { id: 'pages' }>, page: number) => {
    setError(null);
    setBusy(true);
    try {
      const pic = asPicture(await pdfPage(s.doc, page));
      s.doc.close();
      s.thumbs.forEach((u) => URL.revokeObjectURL(u));
      gotPicture(pic);
    } catch (e) { fail(e); } finally { setBusy(false); }
  };

  // Desktop: drop the file anywhere on the first screen.
  const [dragging, setDragging] = useState(false);
  const dropProps = step.id === 'start' && !busy ? {
    onDragOver: (e: React.DragEvent) => { if (!dragsFiles(e)) return; e.preventDefault(); setDragging(true); },
    onDragLeave: (e: React.DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false); },
    onDrop: (e: React.DragEvent) => { if (!dragsFiles(e)) return; e.preventDefault(); setDragging(false); void onPlanFile(e.dataTransfer.files[0]); },
  } : {};

  // Each new step starts at its top, so its first words and its first button are in view.
  const pageRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = pageRef.current;
    if (!el) return;
    el.scrollTop = 0;
    for (let p = el.parentElement; p; p = p.parentElement) if (p.scrollTop) p.scrollTop = 0;
    if (window.scrollY) window.scrollTo(0, 0);
  }, [step.id]);

  const cm = parseCm(cmText);
  const problem = line ? scaleProblem(line, cm) : null;
  const scale = line ? cmPerPx(line, cm) : null;

  // ----- step 2: read it (the scale from the plan, or the owner's line), or trace it by hand -----
  const read = async (pic: Picture, owner?: { pxLength: number; cm: number }) => {
    if (!api) return;
    setError(null);
    setStep({ id: 'reading', pic });
    const ctl = new AbortController();
    abort.current = ctl;
    let photoId: string | undefined;
    try {
      const page = pageForRead(pic.pageMm);
      const started = await onScan(async (scanId) => {
        const id = await planOn(scanId, pic);
        photoId = id;
        return { id, job: await api.planRead(scanId, id, { ...(owner ? { scale: owner } : {}), ...(page ? { page } : {}) }) };
      });
      const job = await waitForJob(api, started.job, { signal: ctl.signal });
      if (job.status !== 'done' || !job.result) throw job.error ?? new Error('Lumen could not read that plan.');
      if (afterRead(job.result) === 'proposal') {
        showProposal({ id: 'proposal', pic, plan: job.result, photoId: started.id });
        playSound('success');
      } else {
        // Read, but nothing on the plan said how big it is: one line from the owner, then the same proposal, rescaled.
        toScale(pic, job.result, started.id);
      }
    } catch (e) {
      const code = errorCode(e);
      if (code === 'cancelled') return;
      // This scan has had all its plan reads or plan pictures: the next try starts a fresh scan.
      if (code === 'plan_read_limit' || code === 'plan_limit') scans?.forget(scans.peek());
      toScale(pic, undefined, photoId);
      if (code === 'daily_limit') { usedUpReads(); playSound('error'); return; } // the notice on the next screen says when
      if (code === 'ai_not_connected') { aiOff(); playSound('error'); return; } // the notice on the next screen says so
      fail(e);
    }
  };

  /** The owner's scale line on a proposal that is already read: rescaled here, no second read. */
  const applyScale = (s: Extract<Step, { id: 'scale' }>) => {
    if (!line || cm === null || scale === null) return;
    setError(null);
    if (afterScale(!!(s.plan && s.photoId)) === 'read') { void read(s.pic, scaleBody(line, cm)); return; }
    const next = { id: 'proposal' as const, pic: s.pic, plan: rescalePlan(s.plan!, scale), photoId: s.photoId! };
    // "Fix it" (s.back set): ids stay the same, so a rename or "leave out" from before the fix stays.
    // A new plan with no scale on it (no s.back): a fresh proposal, so edits from an earlier plan are cleared.
    if (s.back) setStep(next);
    else showProposal(next);
    playSound('success');
  };

  /** Puts the plan picture under the Plan for tracing (with or without the AI). */
  const keepUnderlay = async (pic: Picture, k: number) => {
    await keepLocalUnderlay({ blob: pic.blob, widthPx: pic.width, heightPx: pic.height, cmPerPx: k });
    if (!api) return;
    // The picture Lumen read is already on this scan; a picture to trace goes up now.
    await onScan(async (scanId) => api.keepUnderlay(scanId, await planOn(scanId, pic), k));
  };

  const trace = async (pic: Picture) => {
    if (scale === null) return;
    setBusy(true);
    setError(null);
    try {
      await keepUnderlay(pic, scale);
      // Centred on what is already drawn, so it can be lined up; moved exactly under "Your own floor plan".
      setUnderlayPrefs({ offset: centredOffset(store.get().layout.walls, { widthPx: pic.width, heightPx: pic.height, cmPerPx: scale }), visible: true });
      playSound('success');
      navigate('/plan');
    } catch (e) { fail(e); } finally { setBusy(false); }
  };

  // ----- step 2b: use the proposal -----
  const applyLayout = async (s: Extract<Step, { id: 'proposal' }>) => {
    setBusy(true);
    setError(null);
    try {
      const rooms: Record<string, { name?: string; archetype?: RoomArchetype }> = {};
      for (const r of s.plan.rooms) {
        const name = names[r.id]?.trim();
        rooms[r.id] = { ...(name ? { name } : {}), ...(types[r.id] ? { archetype: types[r.id] } : {}) };
      }
      const merged = planToLayout(store.get().layout, s.plan, { removedRooms, removedWalls, rooms });
      keepBackup(store.get().layout);
      store.editLayout(() => merged.layout, { trusted: true });
      store.setPlanSelection(null);
      setTour(planTour(store.get().layout));
      setStep({ id: 'applied' });
      playSound('success');
      // The underlay is a nice-to-have: the layout is in even if keeping the picture fails. The walls were
      // measured from the picture's corner, so it sits at the plan's origin.
      setUnderlayPrefs({ offset: [0, 0], visible: true });
      underlaySaving.current = keepUnderlay(s.pic, s.plan.cmPerPx).catch(() => {});
    } catch (e) { fail(e); } finally { setBusy(false); }
  };

  const undoImport = () => {
    const b = backup;
    if (!b) return;
    store.editLayout(() => ({ ...b.layout, version: store.get().layout.version }), { trusted: true });
    forgetBackup();
    playSound('success');
    navigate('/plan');
  };

  // ----- step 3/4: photos, then furniture -----

  // Rooms whose photos are kept already (docs/ROOM-PHOTOS.md): a new read of them needs no keep first. Value: the
  // scan their read counts on (null: a read from the room's photos page, outside the flow).
  const kept = useRef(new Map<string, string | null>(gotJob && retakeId ? [[retakeId, null]] : []));
  // The plan's doors and windows each room read was sent, as layout openings (its answer's planOpening indexes them).
  const readRefs = useRef(new Map<string, OpeningRef[]>());

  // The newest read of each room: a room sent again (new photos) takes the place of its older read, whose answer is dropped.
  const readGen = useRef(new Map<string, number>());
  /** Follows one room read to its end. */
  const follow = useCallback((roomId: string, started: Promise<Job<RoomResult>>, photoIds: string[], scanId: () => string | null) => {
    if (!api) return;
    const gen = (readGen.current.get(roomId) ?? 0) + 1;
    readGen.current.set(roomId, gen);
    const newest = () => readGen.current.get(roomId) === gen;
    setJobs((j) => ({ ...j, [roomId]: { status: 'running' } }));
    (async () => {
      const job: Job<RoomResult> = await waitForJob(api, await started);
      if (job.status !== 'done' || !job.result) throw job.error ?? new Error('Lumen could not read those photos.');
      if (newest()) setJobs((j) => ({ ...j, [roomId]: { status: 'done', result: job.result!, jobId: job.id } }));
    })().catch((e) => {
      if (!newest()) return;
      const code = errorCode(e);
      // Gone (its photos went with it) or out of room reads: the next photos and rooms go on a new scan.
      if (isNoScan(e) || code === 'room_read_limit') scans?.forget(scanId());
      if (code === 'daily_limit') usedUpReads();
      if (code === 'ai_not_connected') aiOff();
      const final = code === 'room_read_limit' || code === 'daily_limit' || code === 'room_daily_limit' || code === 'ai_not_connected' || isNoScan(e);
      setJobs((j) => ({ ...j, [roomId]: { status: 'failed', error: errorText(e), photoIds, canRetry: !final } }));
    });
  }, [api, scans, errorText, usedUpReads, aiOff]);

  /**
   * A room's photos are final: they become the room's kept set (taking the place of the old ones), then Lumen reads
   * the room. A room whose photos are kept already ("Try again", "Read the room again") is only read. `fresh`: the
   * tour sent them (also a room sent before whose photos changed): always kept again, so the read sees the new set.
   */
  const startRoomRead = useCallback((roomId: string, photoIds: string[], byShot?: (string | undefined)[], shots?: Shot[], fresh = false) => {
    if (!api) return;
    const layoutNow = store.get().layout;
    const room = layoutNow.rooms.find((r) => r.id === roomId);
    if (!room) return;
    const known = !fresh && kept.current.has(roomId);
    if (!known && !photoIds.length) return;
    let scanId: string | null = null;
    const started = (async () => {
      if (known) {
        scanId = kept.current.get(roomId) ?? null;
      } else {
        const planned = tour.find((t) => t.roomId === roomId)?.shots ?? [];
        const slots = byShot ?? photoIds;
        const all = shots ?? withExtras(planned, Math.max(0, slots.length - planned.length), room, slots.length);
        const fromTour: KeepPhoto[] = byShot ? keepFromTour(all, byShot, planned.length) : keepFromTour(all, photoIds, planned.length);
        // The review's extra photos of this room stay, after the tour's.
        const extras = (extraKept.current.get(roomId) ?? []).filter((e) => !fromTour.some((k) => k.photoId === e.photoId));
        const list = [...fromTour, ...extras];
        // Each photo is kept from the scan it went up on (a full scan makes a new one mid-tour), in shot order.
        const current = await ensureScan();
        const groups: { scanId: string; photos: KeepPhoto[] }[] = [];
        for (const k of list.slice(0, perRoom)) {
          const on = photoScans.current.get(k.photoId) ?? current;
          const last = groups[groups.length - 1];
          if (last?.scanId === on) last.photos.push(k); else groups.push({ scanId: on, photos: [k] });
        }
        for (const [i, g] of groups.entries()) {
          if (i === 0) await api.setRoomPhotos(roomId, g.scanId, g.photos);
          else await api.addRoomPhotos(roomId, g.scanId, g.photos);
        }
        scanId = groups[groups.length - 1]?.scanId ?? current;
        kept.current.set(roomId, scanId);
      }
      const body = roomReadBody(store.get().layout, roomId, scanId);
      if (!body) throw new Error("Lumen can't find that room in your plan.");
      readRefs.current.set(roomId, openingRefs(store.get().layout, roomId));
      return api.readRoom(roomId, body);
    })();
    follow(roomId, started, photoIds, () => scanId);
  }, [api, store, tour, ensureScan, perRoom, follow]);

  // Every photo of the tour (keyed `room:shot`) and each room's photos as last sent: "Back to the photos" opens the
  // tour again with all of them, and a room only looked at is not read again (docs/LAYOUT-IMPORT.md "Look back, choose, save").
  const tourPhotos = useRef<Record<string, Taken>>({});
  const sentSigs = useRef<Record<string, string>>({});
  const [reopen, setReopen] = useState<{ at: TourAt; n: number } | null>(null);
  const [reviewFrom, setReviewFrom] = useState<string | null>(null);
  // The Furniture step's own work, kept while the tour is open again; the camera photos for "Save to my phone".
  const reviewMemo = useRef(newReviewMemo());
  const originals = useRef(new Map<string, File>());
  // While the tour is open again: the rooms sent to be read again (the review opens at the first of them).
  const reopened = useRef<Set<string> | null>(null);
  // The tour was only looked at (nothing read again): no sound when the Furniture step comes back.
  const quietFill = useRef(false);
  const onTourPhotos = useCallback((t: Record<string, Taken>) => { tourPhotos.current = { ...tourPhotos.current, ...t }; }, []);
  const roomFromTour = useCallback((roomId: string, photoIds: string[], byShot?: (string | undefined)[], shots?: Shot[]) => {
    const sig = photoSignature(byShot ?? photoIds);
    if (sentSigs.current[roomId] === sig) return; // the same photos: no new read
    sentSigs.current[roomId] = sig;
    reopened.current?.add(roomId);
    // A new read: that room's review starts again from its new result.
    const { [roomId]: _old, ...rest } = reviewMemo.current.edited;
    reviewMemo.current.edited = rest;
    startRoomRead(roomId, photoIds, byShot, shots, true);
  }, [startRoomRead]);
  const tourDone = (skipped: boolean) => {
    const re = reopened.current;
    reopened.current = null;
    if (re) {
      quietFill.current = re.size === 0;
      // The first room (in plan order) that was read again, so no new read goes unseen; else the room left from.
      const first = store.get().layout.rooms.map((r) => r.id).find((id) => re.has(id));
      if (first) setReviewFrom(first);
    }
    setSkippedTour(skipped);
    setStep({ id: 'filling' });
  };
  /** "Back to the photos" on the Furniture step: the tour again on that room, with every photo it has. */
  const backToPhotos = (roomId: string) => {
    const room = tour.findIndex((t) => t.roomId === roomId);
    if (room < 0) return;
    setError(null);
    setReviewFrom(roomId);
    reopened.current = new Set();
    setReopen((r) => ({ at: { room, shot: 0 }, n: (r?.n ?? 0) + 1 }));
    setStep({ id: 'tour' });
  };

  // From the room's photos page: the read is already running.
  useEffect(() => {
    if (!api || !gotJob || !retakeId) return;
    follow(retakeId, api.job<RoomResult>(gotJob), [], () => null);
  }, [api, gotJob, retakeId, follow]);

  const pending = Object.values(jobs).filter((j) => j.status === 'running').length;
  useEffect(() => {
    if (step.id !== 'filling' || pending) return;
    // Every room that was read goes to the review, failed ones too: that is where the reason and
    // "Try again" are. Only a tour with no room read at all goes straight to the end.
    const all = Object.values(jobs);
    const quiet = quietFill.current;
    quietFill.current = false;
    if (quiet) { /* only looked at the photos: the sound played the first time */ }
    else if (all.some((j) => j.status === 'done')) playSound('success');
    else if (all.length) playSound('error');
    setStep({ id: all.length ? 'review' : 'done' });
  }, [step.id, pending, jobs]);

  const [notice, setNotice] = useState<string | null>(null);
  // Retake, or a room that has furniture already: "Replace the furniture in …?" first (the review asks), then the
  // room's old furniture goes and the new goes in, one undo step.
  const [replaced, setReplaced] = useState(false);
  const needsReplace = useCallback((roomId: string) => !!retakeId || roomHasFill(store.get().layout, roomId), [retakeId, store]);
  const applyRoom = (roomId: string, items: ReviewItem[], replace: boolean) => {
    const skippedText = (n: number) => `${n} ${n === 1 ? 'thing' : 'things'} could not be added. You can add ${n === 1 ? 'it' : 'them'} in the Plan.`;
    if (replace) {
      const { layout: next, added, removed, skipped } = replaceRoomFill(store.get().layout, roomId, items);
      if (added || removed) { store.editLayout(() => next, { trusted: true }); setReplaced(true); }
      setNotice(skipped ? skippedText(skipped) : null);
      if (retakeId) setStep({ id: 'done' });
      playSound(skipped ? 'error' : 'success');
      return;
    }
    const { layout: next, added, skipped } = applyRoomFill(store.get().layout, roomId, items);
    if (added) store.editLayout(() => next, { trusted: true });
    if (skipped) {
      setNotice(skippedText(skipped));
      playSound('error');
    } else {
      setNotice(null);
      if (added) playSound('success');
    }
  };

  const finish = () => {
    setStep({ id: 'done' }); // the 'done' effect deletes the scan's photos
    // Screen Tap only when something was read; the Double Buzz already played when every read failed.
    if (Object.values(jobs).some((j) => j.status === 'done')) playSound('success');
  };

  // ----- screens -----
  const n = retakeId ? RETAKE_STEP_NO[step.id] ?? 1 : STEP_NO[step.id];
  const stepNames = retakeId ? RETAKE_STEP_NAMES : STEP_NAMES;
  const roomName = retakeRoom?.name ?? 'this room';
  let body: ReactNode;
  switch (step.id) {
    case 'start':
      if (retakeId) {
        body = (
          <>
            <p className="imp-lead">Take new photos of {retakeRoom ? roomWord(retakeRoom) : 'this room'}. Lumen looks at them again and puts new furniture in this room only.</p>
            {ready && !retakeRoom
              ? <p className="notice warn" role="alert"><CircleAlert size={16} aria-hidden="true" /> Lumen can't find that room in your plan. Pick it again in the Plan.</p>
              : api
                ? <AiState api info={info} infoError={infoError} />
                : <p className="notice info"><Info size={16} aria-hidden="true" /> In the demo Lumen can't look at photos. Sign in to retake a room.</p>}
            <div className="imp-actions">
              <button className="btn primary large" onClick={() => navigate('/plan')}>Back to the Plan</button>
            </div>
          </>
        );
        break;
      }
      body = (
        <>
          <p className="imp-lead">Add your floor plan. Lumen draws your walls and rooms from it, and reads its size from the measurements on it. Then you check them.</p>
          <AiState api={!!api} info={info} infoError={infoError} />
          <label className="btn primary large imp-file" data-busy={busy || undefined}>
            <FileImage size={18} aria-hidden="true" /> {busy ? 'Opening…' : 'Add your floor plan'}
            <input type="file" accept={ACCEPT} className="sr-only" disabled={busy} onChange={(e) => { void onPlanFile(e.target.files?.[0]); e.target.value = ''; }} />
          </label>
          <p className="imp-help">A PDF, a photo, a screenshot or an SVG of the plan works.<span className="imp-drop-hint"> You can also drop the file here.</span></p>
          {ai && haveRooms && (
            <div className="imp-skip" data-testid="skip-to-photos">
              <p className="imp-help">Your rooms are already drawn? Keep them and go straight to the photos.</p>
              <button className="btn large" onClick={() => { setError(null); setTour(planTour(layout)); setStep({ id: 'tour' }); }}><Camera size={18} aria-hidden="true" /> Skip to the photos</button>
            </div>
          )}
        </>
      );
      break;
    case 'pages': {
      const s = step;
      body = (
        <>
          <p className="imp-lead">This PDF has {s.doc.pages} pages. Tap the page with your floor plan.</p>
          {s.doc.pages > MAX_PDF_PAGES && <p className="imp-help">Lumen shows the first {MAX_PDF_PAGES} pages.</p>}
          <ul className="imp-pages" aria-label="Pages of your PDF">
            {s.thumbs.map((url, i) => (
              <li key={url}>
                <button className="btn imp-page" disabled={busy} onClick={() => void onPage(s, i + 1)}>
                  <img src={url} alt="" />
                  <span>Page {i + 1}</span>
                </button>
              </li>
            ))}
          </ul>
          <div className="imp-actions">
            <button className="btn ghost large" onClick={() => { s.doc.close(); s.thumbs.forEach((u) => URL.revokeObjectURL(u)); setStep({ id: 'start' }); setError(null); }}>Pick another file</button>
          </div>
        </>
      );
      break;
    }
    case 'scale': {
      const pic = step.pic;
      const s = step;
      const lead = s.back
        ? 'Drag the ends of the line onto a wall you know the length of. Then type how long it is.'
        : s.plan
          ? 'Lumen read your plan, but could not find how big it is. Drag the ends of the line onto something you know the length of, like the longest outside wall. Then type how long it is.'
          : 'Drag the ends of the line onto something you know the length of, like the longest outside wall. Then type how long it is.';
      body = (
        <>
          <p className="imp-lead">{lead}</p>
          {line && <ScaleCanvas pic={pic} line={line} onLine={setLine} />}
          <div className="imp-cm">
            <label htmlFor={`${uid}-cm`}>How long is the line?</label>
            <div className="imp-cm-field">
              <input id={`${uid}-cm`} className="input imp-input" inputMode="text" autoComplete="off" placeholder="540" value={cmText}
                onChange={(e) => setCmText(e.target.value)} aria-describedby={`${uid}-cm-help`} />
              <span aria-hidden="true">cm</span>
            </div>
            <p id={`${uid}-cm-help`} className="imp-help" role={cmText && problem ? 'alert' : undefined}>{cmText && problem ? problem : 'Measure it, or read it off the plan. Centimetres, or add m (like 5.4 m).'}</p>
          </div>
          {!s.plan && <AiState api={!!api} info={info} infoError={infoError} compact />}
          <div className="imp-actions">
            {s.plan
              ? <button className="btn primary large" disabled={!!problem || busy} onClick={() => applyScale(s)}><Check size={18} /> Use this size</button>
              : ai && <button className="btn primary large" disabled={!!problem || busy} onClick={() => applyScale(s)}>Read my plan</button>}
            {s.back
              ? <button className="btn large" onClick={() => { setError(null); setStep(s.back!); }}>Back</button>
              : <button className={s.plan || ai ? 'btn large' : 'btn primary large'} disabled={!!problem || busy} onClick={() => void trace(pic)}>Trace it by hand</button>}
            {!s.back && <button className="btn ghost large" onClick={() => { setStep({ id: 'start' }); setError(null); }}>Pick another picture</button>}
          </div>
        </>
      );
      break;
    }
    case 'reading':
      body = (
        <Progress title="Lumen is reading your plan" text="This takes about 20 to 60 seconds. You can wait here.">
          <button className="btn large" onClick={() => { abort.current?.abort(); toScale(step.pic, undefined, planPhotoId(step.pic)); }}>Stop</button>
        </Progress>
      );
      break;
    case 'proposal': {
      const { plan, pic } = step;
      const sel = pick?.type === 'room' ? plan.rooms.find((r) => r.id === pick.id) : null;
      const selWall = pick?.type === 'wall' ? plan.walls.find((w) => w.id === pick.id) : null;
      const toggle = (set: Set<string>, id: string) => { const s = new Set(set); if (s.has(id)) s.delete(id); else s.add(id); return s; };
      const kept = plan.rooms.filter((r) => !removedRooms.has(r.id)).length;
      const said = scaleSummary(plan);
      body = (
        <>
          <p className="imp-lead">Here is what Lumen found. Tap a room or a wall to change it. You can change everything later in the Plan too.</p>
          <div className="imp-scale-note" data-testid="scale-note">
            <span><Ruler size={16} aria-hidden="true" /> {said ?? 'Lumen set the scale.'}</span>
            <button className="btn ghost" onClick={() => toScale(pic, plan, step.photoId, step)}>Scale looks wrong? Fix it</button>
          </div>
          <ProposalCanvas pic={pic} plan={plan} removedRooms={removedRooms} removedWalls={removedWalls} names={names} pick={pick} onPick={setPick} />
          <p className="imp-count" role="status">{plan.walls.length - removedWalls.size} walls · {kept} rooms</p>
          {plan.flags.length > 0 && (
            <ul className="imp-flags" aria-label="Things Lumen changed">
              {plan.flags.map((f, i) => <li key={i}><CircleAlert size={14} aria-hidden="true" /> {f.message}</li>)}
            </ul>
          )}
          {selWall && (
            <div className="imp-edit glass-soft" role="region" aria-label="Selected wall">
              <strong>This wall</strong>
              {!removedWalls.has(selWall.id) && (
                <CmField label="Length" min={10} max={5000}
                  value={Math.hypot(selWall.b[0] - selWall.a[0], selWall.b[1] - selWall.a[1]) / 100}
                  help="Its start stays put; the end moves, and the walls joined to it follow."
                  onCommit={(m) => setStep({ ...step, plan: setProposedWallLength(plan, selWall.id, m * 100) })} />
              )}
              <button className="btn large" onClick={() => setRemovedWalls((s) => toggle(s, selWall.id))}>
                {removedWalls.has(selWall.id) ? 'Put this wall back' : 'Leave this wall out'}
              </button>
            </div>
          )}
          <h2 className="imp-sub">Rooms</h2>
          <ul className="imp-rooms">
            {plan.rooms.map((r) => {
              const off = removedRooms.has(r.id);
              return (
                <li key={r.id} data-off={off || undefined} data-selected={sel?.id === r.id || undefined}>
                  <input className="input imp-input" aria-label={`Name of ${r.name}`} value={names[r.id] ?? r.name} disabled={off}
                    onFocus={() => setPick({ type: 'room', id: r.id })} onChange={(e) => setNames((m) => ({ ...m, [r.id]: e.target.value }))} />
                  <select className="select imp-select" aria-label={`Type of ${names[r.id] ?? r.name}`} value={types[r.id] ?? r.archetype} disabled={off}
                    onChange={(e) => setTypes((m) => ({ ...m, [r.id]: e.target.value as RoomArchetype }))}>
                    {ARCHETYPES.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
                  </select>
                  <button className="btn imp-toggle" onClick={() => setRemovedRooms((s) => toggle(s, r.id))}
                    aria-label={off ? `Put ${names[r.id] ?? r.name} back` : `Leave ${names[r.id] ?? r.name} out`}>
                    {off ? 'Put back' : 'Leave out'}
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="imp-actions">
            <button className="btn primary large" disabled={busy || (!kept && removedWalls.size === plan.walls.length)} onClick={() => void applyLayout(step)}><Check size={18} /> Use this layout</button>
            <button className="btn ghost large" onClick={() => { setStep({ id: 'start' }); setError(null); }}>Pick another picture</button>
          </div>
          <p className="imp-help">Your old layout is kept. You can go back to it.</p>
        </>
      );
      break;
    }
    case 'applied':
      body = (
        <>
          <Done title="Your walls and rooms are in" text="Next, take a few photos of each room. Lumen then suggests the furniture and lamps it sees." />
          <UndoBar onUndo={backup ? undoImport : undefined} />
          <div className="imp-actions">
            {ai && tour.length > 0 && <button className="btn primary large" onClick={() => setStep({ id: 'tour' })}><Camera size={18} /> Start the photo tour</button>}
            <button className={ai && tour.length ? 'btn large' : 'btn primary large'} onClick={() => navigate('/plan')}>Open the Plan</button>
          </div>
        </>
      );
      break;
    case 'tour':
      body = (
        <>
        {retakeId && <p className="imp-help imp-retake-tip" data-testid="retake-tip">More photos from different corners give a better result. Lumen looks at up to {perRead} photos of a room. These new photos take the place of the old ones.</p>}
        <PhotoTour
          key={reopen?.n ?? 0}
          layout={layout} tour={tour} upload={(blob) => upload('photo', blob)} prepare={toPicture}
          onRoomDone={roomFromTour} jobs={jobs} scanId={ensureScan} perRoom={perRoom}
          sent={sentSigs.current} onPhotos={onTourPhotos}
          {...(reopen ? { start: reopen.at, given: tourPhotos.current } : {})}
          originals={originals.current} onFinish={tourDone}
        />
        </>
      );
      break;
    case 'filling':
      body = <Progress title="Lumen is looking at your photos" text={`${pending} ${pending === 1 ? 'room' : 'rooms'} to go. This takes about 20 to 60 seconds a room.`} />;
      break;
    case 'review':
      body = (
        <>
          <ReviewStep layout={layout} jobs={jobs} openingRefs={(id) => readRefs.current.get(id)} onApply={applyRoom} needsReplace={needsReplace} onRetry={startRoomRead} onDone={finish} notice={notice} keeper={keeper}
            startRoom={reviewFrom} memo={reviewMemo.current} onBackToPhotos={tour.length ? backToPhotos : undefined} />
        </>
      );
      break;
    case 'done':
      if (retakeId) {
        body = (
          <>
            <Done title={replaced ? `${roomName} is done` : `Nothing changed in ${roomName}`} text={retakeDoneText(jobs, replaced)} />
            {notice && <p className="notice warn" role="alert"><CircleAlert size={16} aria-hidden="true" /> {notice}</p>}
            {replaced && (
              <div className="imp-undo">
                <span>Not what you wanted?</span>
                <button className="btn large" onClick={() => { if (store.undoLayout()) playSound('success'); setReplaced(false); }}><Undo2 size={18} /> Undo</button>
              </div>
            )}
            <div className="imp-actions">
              <button className="btn primary large" onClick={() => navigate('/plan')}>Open the Plan</button>
              <button className="btn large" onClick={() => navigate('/')}>See it in 3D</button>
            </div>
          </>
        );
        break;
      }
      body = (
        <>
          <Done title="Your home is ready" text={doneText(jobs, skippedTour)} />
          {notice && <p className="notice warn" role="alert"><CircleAlert size={16} aria-hidden="true" /> {notice}</p>}
          <UndoBar onUndo={backup ? undoImport : undefined} />
          <div className="imp-actions">
            <button className="btn primary large" onClick={() => navigate('/')}>See it in 3D</button>
            <button className="btn large" onClick={() => navigate('/plan')}>Open the Plan</button>
          </div>
        </>
      );
      break;
  }

  return (
    <div className="page imp" data-step={step.id} ref={pageRef} {...dropProps}>
      <div className="imp-inner">
        <button className="btn ghost imp-back" onClick={() => { abort.current?.abort(); navigate('/plan'); }}><ArrowLeft size={18} /> Plan</button>
        <h1 className="page-title">{retakeId ? `Retake photos · ${roomName}` : 'Use my own floor plan'}</h1>
        <ol className="imp-steps" aria-label="Steps">
          {stepNames.map((s, i) => (
            <li key={s} aria-current={i + 1 === n ? 'step' : undefined} data-done={i + 1 < n || undefined}>{s}</li>
          ))}
        </ol>
        <section className="imp-card" aria-live="polite" data-drop={dragging && step.id === 'start' ? '' : undefined}>
          {body}
          {error && <p className="notice warn imp-error" role="alert"><CircleAlert size={16} aria-hidden="true" /> {error}</p>}
        </section>
      </div>
    </div>
  );
}

/** The last screen's sentence: honest when no photo could be read. */
export function doneText(jobs: Record<string, RoomJob>, skippedTour: boolean): string {
  const all = Object.values(jobs);
  if (!all.length) return skippedTour ? 'You can add furniture and lamps in the Plan any time.' : 'Everything can still be moved and changed in the Plan.';
  if (all.every((j) => j.status === 'failed')) return 'Lumen could not read your photos. You can add furniture in the Plan.';
  return 'Everything can still be moved and changed in the Plan.';
}

/** The last screen's sentence after "Retake photos of this room". */
export function retakeDoneText(jobs: Record<string, RoomJob>, replaced: boolean): string {
  if (replaced) return 'The new furniture is in. Lamps linked to your lights stayed. You can still move and change everything in the Plan.';
  const all = Object.values(jobs);
  if (all.length && all.every((j) => j.status === 'failed')) return 'Lumen could not read your photos. The room is as it was.';
  return 'The room is as it was. You can try again any time.';
}

function AiState({ api, info, infoError, compact }: { api: boolean; info: ImportInfo | null; infoError: string | null; compact?: boolean }) {
  if (!api) {
    return compact ? null : (
      <p className="notice info"><Info size={16} aria-hidden="true" /> In the demo Lumen can't read plans. You can still put your plan under the Plan and trace it.</p>
    );
  }
  if (infoError) return <p className="notice warn"><CircleAlert size={16} aria-hidden="true" /> {infoError}</p>;
  if (!info) return compact ? null : <p className="imp-help">Checking…</p>;
  if (!info.aiConnected) {
    return (
      <p className="notice info imp-no-ai" role="status"><Info size={16} aria-hidden="true" />
        <span><strong>The AI isn't switched on in AWS yet.</strong> You can still put your plan under the Plan and trace it.</span>
      </p>
    );
  }
  if (outOfReads(info)) {
    return (
      <p className="notice info imp-no-ai" role="status" data-testid="out-of-reads"><Info size={16} aria-hidden="true" />
        <span><strong>{outOfReadsText(info.aiReadsResetAt)}</strong> You can still put your plan under the Plan and trace it.</span>
      </p>
    );
  }
  return <p className="imp-cost" data-testid="cost">{info.costHint || 'About $2–8 per home scan'}. You check everything before it is used.</p>;
}

function Progress({ title, text, children }: { title: string; text: string; children?: ReactNode }) {
  return (
    <div className="imp-progress" role="status">
      <div className="imp-progress-bar" aria-hidden="true"><span /></div>
      <strong>{title}</strong>
      <p>{text}</p>
      {children && <div className="imp-actions">{children}</div>}
    </div>
  );
}

function Done({ title, text }: { title: string; text: string }) {
  return (
    <div className="imp-done">
      <span className="imp-done-mark" aria-hidden="true"><Check size={22} /></span>
      <h2>{title}</h2>
      <p>{text}</p>
    </div>
  );
}

function UndoBar({ onUndo }: { onUndo?: () => void }) {
  if (!onUndo) return null;
  return (
    <div className="imp-undo">
      <span>Your old layout is kept.</span>
      <button className="btn large" onClick={onUndo}><Undo2 size={18} /> Undo / go back to my old layout</button>
    </div>
  );
}
