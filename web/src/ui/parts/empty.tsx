/** What the Rooms and Scenes pages say when there is nothing to show (docs/LOOK.md "Pages"). */
import { navigate, useApp } from '../context';
import { roomPath, settingsPath } from '../settings/routes';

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

/** `roomId`: the room or group picked. In a home with lamps, the way on is to put some in it; else to find new ones. */
export function NoLamps({ roomId }: { roomId?: string | null }) {
  const some = useApp((s) => !!s.home?.lights.length);
  const room = some ? roomId : null;
  return (
    <div className="empty">
      <span>No {room ? 'lamps in this room' : 'rooms or lamps on your bridge'} yet.</span>
      <button type="button" className="btn primary" onClick={() => navigate(room ? roomPath(room) : settingsPath('lights'))}>
        {room ? 'Add lamps to it' : 'Find new lamps'}
      </button>
    </div>
  );
}
