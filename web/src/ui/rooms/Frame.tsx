/** The frame of a page under Rooms (docs/LOOK.md "Pages"): a key back, a title, a narrow column. */
import { ChevronLeft } from 'lucide-react';
import type { ReactNode } from 'react';
import { navigate } from '../context';

export function RoomsFrame({ title, sub, back = 'Rooms', onBack, children }: {
  title: string;
  sub?: string;
  /** The word on the key back. */
  back?: string;
  onBack: () => void;
  children: ReactNode;
}) {
  return (
    <div className="page">
      <div className="page-inner rooms-narrow">
        <button type="button" className="btn rooms-back" onClick={onBack}><ChevronLeft size={20} aria-hidden="true" /> {back}</button>
        <header className="rooms-title">
          <h1 className="page-title">{title}</h1>
          {sub && <p className="page-sub">{sub}</p>}
        </header>
        {children}
      </div>
    </div>
  );
}

/** Goes to `path` in place of this page, so Back does not return to a form already sent. */
export function replacePath(path: string) {
  history.replaceState(null, '', path);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

/** Back to the list, or to where the person came from. */
export const toRooms = () => navigate('/rooms');
