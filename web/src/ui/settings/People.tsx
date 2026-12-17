/** Settings → People (docs/PEOPLE.md, docs/drawings/people.html): the owner adds and looks after people. */
import { AlertTriangle, ChevronDown, Mail, Power, Trash2, Undo2, UserPlus } from 'lucide-react';
import { useCallback, useEffect, useId, useState, type FormEvent } from 'react';
import type { Person } from '../../../../shared/contract';
import {
  STATUS_WORDS, checkPerson, cleanEmail, cleanName, deleteWords, displayName, homeWords, initial, peopleErrorText,
  sortPeople, withPerson,
} from '../../lib/people';
import { playSound } from '../../lib/sound';
import { useAppStore, useApp } from '../context';
import { ConfirmDialog } from './ConfirmDialog';
import { useHeading } from './headings';

const TONE: Record<Person['status'], string> = { active: 'ok', invited: 'warn', off: 'idle' };

/** What just happened, with a way back when there is one. */
type Note = { text: string; undo?: () => void } | null;

export function PeopleScreen() {
  const store = useAppStore();
  const demo = useApp((s) => s.mode === 'demo');
  const [people, setPeople] = useState<Person[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<Note>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [asking, setAsking] = useState<Person | null>(null);
  const [askError, setAskError] = useState<string | null>(null);
  const H = useHeading();
  const api = store.provider;

  const load = useCallback(async () => {
    setLoadError(null);
    try { setPeople(sortPeople(await api.listPeople())); }
    catch (e) { playSound('error'); setLoadError(peopleErrorText(e)); }
  }, [api]);
  useEffect(() => { void load(); }, [load]);

  const put = (p: Person) => setPeople((list) => list && withPerson(list, p));

  /** Shows `next` at once, then asks the server; a "no" puts `before` back. */
  const change = async (before: Person, next: Person, call: () => Promise<Person>, done: Note) => {
    setError(null); setNote(null); setBusy(before.id); put(next);
    try { put(await call()); playSound('success'); setNote(done); }
    catch (e) { put(before); playSound('error'); setError(peopleErrorText(e)); }
    finally { setBusy(null); }
  };

  const rename = (before: Person, name: string, email: string, undoable = true) => {
    const fields = { ...(name !== before.name ? { name } : {}), ...(email !== before.email ? { email } : {}) };
    const next = { ...before, ...fields };
    // A new email sends a new invite, so only a name change is offered back.
    const undo = undoable && fields.email === undefined && before.name ? () => void rename(next, before.name, email, false) : undefined;
    void change(before, next, () => api.changePerson(before.id, fields), { text: 'Saved.', undo });
  };

  const setActive = (before: Person, active: boolean, undoable = true) => {
    const next: Person = { ...before, status: active ? 'active' : 'off' };
    const undo = undoable ? () => void setActive(next, !active, false) : undefined;
    const text = active ? `${displayName(before)} is turned on.` : `${displayName(before)} is turned off.`;
    void change(before, next, () => api.setPersonActive(before.id, active), { text, undo });
  };

  const invite = (p: Person) =>
    void change(p, p, () => api.invitePerson(p.id), { text: demo ? 'In the demo, no email is sent.' : `New email sent to ${p.email}.` });

  const remove = async (p: Person) => {
    setBusy(p.id); setAskError(null);
    try {
      await api.deletePerson(p.id);
      setPeople((list) => list && list.filter((x) => x.id !== p.id));
      setAsking(null); setOpen(null); setError(null);
      playSound('success');
      setNote({ text: `${displayName(p)} is deleted.` });
    } catch (e) { playSound('error'); setAskError(peopleErrorText(e)); }
    finally { setBusy(null); }
  };

  const add = async (name: string, email: string) => {
    setError(null); setNote(null);
    const p = await api.addPerson(name, email);
    put(p);
    setAdding(false);
    playSound('success');
    setNote({ text: demo ? `${p.name} is added. In the demo, no email is sent.` : `We emailed ${p.email}. They press Open Lumen and choose a password.` });
  };

  return (
    <div className="people">
      <p className="set-lead">People you add get an email, a password and their own home.</p>

      {note && (
        <div className="notice info people-note" role="status">
          <span>{note.text}</span>
          {note.undo && <button className="btn" onClick={note.undo}><Undo2 size={16} aria-hidden="true" /> Undo</button>}
        </div>
      )}
      {error && <div className="notice warn" role="alert"><AlertTriangle size={16} /><div>{error}</div></div>}

      {adding ? (
        <AddPerson onAdd={add} onCancel={() => setAdding(false)} />
      ) : (
        <div className="set-actions">
          <button className="btn primary large" onClick={() => { setAdding(true); setNote(null); }} disabled={!people}>
            <UserPlus size={18} aria-hidden="true" /> Add a person
          </button>
        </div>
      )}

      <H className="set-sub">Who can use Lumen</H>
      {loadError ? (
        <div className="set-empty">
          <p role="alert">{loadError}</p>
          <button className="btn primary large" onClick={() => void load()}>Try again</button>
        </div>
      ) : !people ? (
        <p className="set-help" role="status">Loading people…</p>
      ) : (
        <>
          <ul className="people-list">
            {people.map((p) => (
              <li key={p.id} data-person={p.id} data-status={p.status}>
                <button className="person-row" aria-expanded={open === p.id} onClick={() => setOpen(open === p.id ? null : p.id)}>
                  <span className="person-face" aria-hidden="true">{initial(p)}</span>
                  <span className="person-text">
                    <span className="person-name">{displayName(p)}</span>
                    <span className="person-email">{p.email}</span>
                    <span className="set-status" data-tone={TONE[p.status]}>
                      <span className="set-status-dot" aria-hidden="true" />
                      <span>{STATUS_WORDS[p.status]}</span>
                    </span>
                  </span>
                  <ChevronDown className="person-chev" size={20} aria-hidden="true" />
                </button>
                {open === p.id && (
                  <PersonPanel
                    person={p} busy={busy === p.id}
                    onSave={(name, email) => rename(p, name, email)}
                    onInvite={() => invite(p)}
                    onActive={(active) => setActive(p, active)}
                    onDelete={() => { setAskError(null); setAsking(p); }}
                  />
                )}
              </li>
            ))}
          </ul>
          {people.length < 2 && <p className="set-help">Nobody else yet. Press Add a person.</p>}
        </>
      )}

      {asking && (
        <ConfirmDialog
          title={`Delete ${displayName(asking)}?`}
          confirmLabel="Yes, delete them"
          cancelLabel="Keep"
          onConfirm={() => void remove(asking)}
          onCancel={() => { if (!busy) setAsking(null); }}
          busy={busy === asking.id}
          error={askError}
        >
          <p>{deleteWords(asking)}</p>
        </ConfirmDialog>
      )}
    </div>
  );
}

function AddPerson({ onAdd, onCancel }: { onAdd: (name: string, email: string) => Promise<void>; onCancel: () => void }) {
  const id = useId();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const wrong = checkPerson(name, email);
    if (wrong) { playSound('error'); setProblem(wrong); return; }
    setBusy(true); setProblem(null);
    try { await onAdd(cleanName(name), cleanEmail(email)); }
    catch (err) { playSound('error'); setProblem(peopleErrorText(err)); setBusy(false); }
  };

  return (
    <form className="person-form set-card-inner" noValidate onSubmit={(e) => void submit(e)} aria-label="Add a person">
      <label className="set-label" htmlFor={`${id}-n`}>Name</label>
      <input id={`${id}-n`} className="input person-input" value={name} autoFocus autoComplete="off" maxLength={60}
        onChange={(e) => setName(e.target.value)} />
      <label className="set-label" htmlFor={`${id}-e`}>Email</label>
      <input id={`${id}-e`} className="input person-input" type="email" inputMode="email" autoCapitalize="none" spellCheck={false}
        autoComplete="off" value={email} maxLength={128} onChange={(e) => setEmail(e.target.value)} />
      <p className="auth-error" role="alert">{problem}</p>
      <div className="set-actions">
        <button type="submit" className="btn primary large" disabled={busy}><Mail size={18} aria-hidden="true" /> {busy ? 'Sending…' : 'Send invite'}</button>
        <button type="button" className="btn large" onClick={onCancel} disabled={busy}>Cancel</button>
      </div>
    </form>
  );
}

function PersonPanel({ person, busy, onSave, onInvite, onActive, onDelete }: {
  person: Person; busy: boolean;
  onSave: (name: string, email: string) => void; onInvite: () => void; onActive: (active: boolean) => void; onDelete: () => void;
}) {
  const id = useId();
  const [name, setName] = useState(person.name);
  const [email, setEmail] = useState(person.email);
  const [problem, setProblem] = useState<string | null>(null);
  // A save that was refused, or undone, puts the fields back to what is really kept.
  useEffect(() => { setName(person.name); setEmail(person.email); }, [person.name, person.email]);
  const isOwner = person.role === 'owner';
  const changed = cleanName(name) !== person.name || cleanEmail(email) !== person.email;

  return (
    <div className="person-panel">
      <p className="set-help">{homeWords(person)}</p>
      <form className="person-form" noValidate onSubmit={(e) => {
        e.preventDefault();
        const wrong = checkPerson(name, email);
        if (wrong) { playSound('error'); setProblem(wrong); return; }
        setProblem(null);
        onSave(cleanName(name), cleanEmail(email));
      }}>
        <label className="set-label" htmlFor={`${id}-n`}>Name</label>
        <input id={`${id}-n`} className="input person-input" value={name} maxLength={60} autoComplete="off" onChange={(e) => setName(e.target.value)} />
        <label className="set-label" htmlFor={`${id}-e`}>Email</label>
        <input id={`${id}-e`} className="input person-input" type="email" inputMode="email" autoCapitalize="none" spellCheck={false}
          autoComplete="off" value={email} maxLength={128} readOnly={isOwner} aria-describedby={isOwner ? `${id}-why` : undefined}
          onChange={(e) => setEmail(e.target.value)} />
        {isOwner && <p className="set-help" id={`${id}-why`}>The owner’s email can’t be changed here.</p>}
        <p className="auth-error" role="alert">{problem}</p>
        <div className="set-actions">
          <button type="submit" className="btn primary large" disabled={busy || !changed}>Save</button>
        </div>
      </form>
      <div className="set-actions">
        {person.status === 'invited' && (
          <button className="btn large" onClick={onInvite} disabled={busy}><Mail size={18} aria-hidden="true" /> Send the invite again</button>
        )}
        {!isOwner && !person.you && (
          <>
            <button className="btn large" onClick={() => onActive(person.status === 'off')} disabled={busy}>
              <Power size={18} aria-hidden="true" /> {person.status === 'off' ? 'Turn on' : 'Turn off'}
            </button>
            <button className="btn large danger" onClick={onDelete} disabled={busy}><Trash2 size={18} aria-hidden="true" /> Delete…</button>
          </>
        )}
      </div>
    </div>
  );
}
