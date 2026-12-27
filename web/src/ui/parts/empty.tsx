/** What the Rooms and Scenes pages say when there is nothing to show (docs/LOOK.md "Pages"). */
import { navigate } from '../context';

/** No room of the plan is called this: a photograph asked for it stays plain. */
export const NOT_ON_PLAN = '__none';

/** Signed in without a bridge: point to Settings instead of an empty or demo page. */
export function ConnectHue({ what }: { what: string }) {
  return (
    <div className="empty">
      <span>Connect your Hue Bridge to see {what}.</span>
      <button className="btn primary" onClick={() => navigate('/settings/lights')}>Open Settings</button>
    </div>
  );
}

export function NoLamps({ room }: { room?: boolean }) {
  return (
    <div className="empty">
      No {room ? 'lamps in this room' : 'rooms or lamps on your bridge'} yet. Add them in the Philips Hue app, then come back.
    </div>
  );
}
