/** The top of a page inside the lamp's panel: Back, what the page is, and the lamp (docs/LOOK.md "The lamp panel"). */
import { ChevronLeft } from 'lucide-react';
import { useEffect, useRef } from 'react';

export function PageHead({ title, name, onBack }: { title: string; name: string; onBack: () => void }) {
  const back = useRef<HTMLButtonElement>(null);
  // The keyboard comes along to the new page.
  useEffect(() => { back.current?.focus({ preventScroll: true }); }, []);
  return (
    <div className="lamp-page-head">
      <button ref={back} type="button" className="btn icon" onClick={onBack} aria-label="Back" title="Back"><ChevronLeft size={22} aria-hidden="true" /></button>
      <div>
        <h3 className="lamp-page-title">{title}</h3>
        <p className="lamp-page-name">{name}</p>
      </div>
    </div>
  );
}
