/**
 * `/unsubscribe#t=<token>`, the stop link of an email (docs/SIGNUP.md "Stop emails"): no sign-in, one tap, then
 * `POST /api/unsubscribe`. Nothing is sent before the tap: mail programs open links by themselves.
 */
import { useEffect, useState } from 'react';
import { unsubscribe } from '../lib/consent';
import { playSound } from '../lib/sound';
import { hasCode, shortMessage } from '../providers/types';
import { BrandMark } from './BrandMark';

const BAD_LINK = 'That link does not work. Open Lumen, then Settings, then Stop emails.';

export function UnsubscribePage({ apiBase }: { apiBase: string | null }) {
  const [token] = useState(() => new URLSearchParams(location.hash.slice(1)).get('t') ?? '');
  const [state, setState] = useState<'ask' | 'busy' | 'done' | 'bad'>(token && apiBase ? 'ask' : 'bad');
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { document.title = 'Stop emails, Lumen'; }, []);

  const stop = async () => {
    setState('busy'); setError(null);
    try {
      await unsubscribe(apiBase!, token);
      setState('done');
      playSound('success');
    } catch (e) {
      playSound('error');
      if (hasCode(e, 'bad_token')) setState('bad');
      else { setError(shortMessage(e)); setState('ask'); }
    }
  };

  return (
    <main className="splash auth">
      <div className="auth-glow" aria-hidden />
      <div className="splash-card auth-card">
        <BrandMark />
        <h1 className="splash-title">{state === 'done' ? 'The emails are stopped' : 'Stop the emails?'}</h1>
        {state === 'done' ? (
          <p className="splash-text" role="status">You get no more emails from Lumen. To use Lumen again, open it and tick the box.</p>
        ) : state === 'bad' ? (
          <p className="auth-error" role="alert">{BAD_LINK}</p>
        ) : (
          <>
            <p className="splash-text">Lumen stops emailing you. Lumen then stops working for you until you tick the box again.</p>
            <p className="auth-error" role="alert">{error}</p>
            <button type="button" className="btn primary large auth-submit" disabled={state === 'busy'} aria-busy={state === 'busy'} onClick={() => void stop()}>
              {state === 'busy' ? <span className="auth-spinner" aria-label="Working" /> : 'Stop emails'}
            </button>
          </>
        )}
        <a className="auth-demo" href="/">Open Lumen</a>
        <a className="auth-terms" href="/terms">Terms and privacy</a>
      </div>
    </main>
  );
}
