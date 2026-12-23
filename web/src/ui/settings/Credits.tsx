/** Settings, Credits: who made what Lumen is made with (docs/INSTALL-AND-SETTINGS.md §2). The words are the root CREDITS.md. */
import { ExternalLink } from 'lucide-react';
import { useEffect, useState } from 'react';
import { parseCredits, type Credits } from '../../lib/credits';
import { useHeading } from './headings';

export function CreditsScreen() {
  const H = useHeading();
  const [credits, setCredits] = useState<Credits | 'failed' | null>(null);
  useEffect(() => {
    let gone = false;
    import('../../../../CREDITS.md?raw').then((m) => { if (!gone) setCredits(parseCredits(m.default)); }, () => { if (!gone) setCredits('failed'); });
    return () => { gone = true; };
  }, []);
  if (credits === 'failed') return <p className="set-lead" role="status">The list could not be loaded. Check your internet, then open this page again.</p>;
  if (!credits) return <p className="set-lead" role="status">One moment…</p>;
  return (
    <>
      {credits.lead.map((t) => <p className="set-lead" key={t}>{t}</p>)}
      {credits.sections.map((s) => (
        <section className="set-card" key={s.title} aria-label={s.title}>
          <H className="set-sub">{s.title}</H>
          {s.text.map((t) => <p className="set-help" key={t}>{t}</p>)}
          {s.items.length > 0 && (
            <ul className="credit-list">
              {s.items.map((c) => (
                <li key={c.name}>
                  <a className="credit-name" href={c.url} target="_blank" rel="noopener noreferrer">{c.name} <ExternalLink size={16} aria-hidden="true" /><span className="sr-only"> (opens in the browser)</span></a>
                  <p className="set-help">{c.words}</p>
                  <p className="credit-licence">Licence: {c.licence}</p>
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}
    </>
  );
}
