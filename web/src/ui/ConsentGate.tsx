/**
 * The gate (docs/SIGNUP.md "The gate"): Lumen is free in return for the owner's emails, and the API refuses every part
 * of a home until the box is ticked. The person ticks it themselves (it never starts ticked), signs out, or deletes
 * their account.
 */
import { useState, type FormEvent } from 'react';
import { noteAccount } from '../lib/account';
import { agree, CONSENT_WORDING, deleteAccount } from '../lib/consent';
import { playSound } from '../lib/sound';
import { hasCode, shortMessage } from '../providers/types';
import { BrandMark } from './BrandMark';
import { ConfirmDialog } from './settings/ConfirmDialog';

export function ConsentGate({ api, email, onTicked, onSignOut }: {
  api: Parameters<typeof agree>[0]; email?: string; onTicked: () => void; onSignOut: () => void;
}) {
  const [ticked, setTicked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The API has newer words than this page: only loading Lumen again shows them. */
  const [old, setOld] = useState(false);
  const [asking, setAsking] = useState(false);

  const run = async (work: () => Promise<unknown>, done: () => void) => {
    setBusy(true);
    setError(null);
    try {
      await work();
      done();
    } catch (e) {
      if (hasCode(e, 'signed_out')) { onSignOut(); return; }
      playSound('error');
      if (hasCode(e, 'consent_version')) { setOld(true); setTicked(false); }
      else setError(shortMessage(e));
      setBusy(false);
    }
  };

  const start = (e: FormEvent) => {
    e.preventDefault();
    if (ticked) { void run(() => agree(api), onTicked); return; }
    setError('Tick the box first. Then press Start.');
    playSound('error');
  };

  return (
    <main className="splash auth">
      <div className="auth-glow" aria-hidden />
      <div className="splash-card auth-card">
        <BrandMark />
        <h1 className="splash-title">Tick the box to start</h1>
        {email && <p className="splash-text">You are signed in as {email}.</p>}
        <form className="auth-form" noValidate onSubmit={start}>
          {old ? (
            <>
              <p className="auth-notice" role="alert">The words have changed. Look at the new ones, then tick the box.</p>
              <button type="button" className="btn primary large auth-submit" onClick={() => location.reload()}>Show the new words</button>
            </>
          ) : (
            <>
              <label className="consent-tick">
                <input type="checkbox" required checked={ticked} disabled={busy} onChange={(e) => { setTicked(e.target.checked); setError(null); }} />
                <span>{CONSENT_WORDING}</span>
              </label>
              <p className="auth-error" role="alert">{asking ? null : error}</p>
              <button type="submit" className="btn primary large auth-submit" disabled={busy} aria-busy={busy}>
                {busy ? <span className="auth-spinner" aria-label="Working" /> : 'Start'}
              </button>
            </>
          )}
        </form>
        <div className="consent-other">
          <button type="button" className="btn ghost" disabled={busy} onClick={onSignOut}>Sign out</button>
          <button type="button" className="btn ghost danger" disabled={busy} onClick={() => { setError(null); setAsking(true); }}>Delete my account</button>
        </div>
      </div>
      {asking && (
        <ConfirmDialog
          title="Delete your account?" confirmLabel="Yes, delete my account" cancelLabel="Keep my account" busy={busy} error={error}
          onCancel={() => { if (!busy) { setAsking(false); setError(null); } }}
          // What this device keeps about the home goes with it.
          onConfirm={() => { void run(() => deleteAccount(api), () => { noteAccount(''); onSignOut(); }); }}
        >
          Your home, your photos and your floor plan in Lumen are gone for good. Your real lamps stay as they are.
        </ConfirmDialog>
      )}
    </main>
  );
}
