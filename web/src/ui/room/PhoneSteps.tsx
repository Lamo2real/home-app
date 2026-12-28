/**
 * "Put on my phone" (docs/SHORTCUTS.md "Put on my phone"): the button's own page as an icon on the phone's Home Screen,
 * in pictured steps. Inside the installed app or the desktop app there is no link to press: it would open in the same
 * window, which switches the lamps at once and has no Share key. The address is copied to the phone's browser instead,
 * and a computer shows a code for the phone's camera.
 */
import { Camera, Check, ClipboardPaste, Copy, EllipsisVertical, Share, SquareArrowOutUpRight, SquarePlus } from 'lucide-react';
import { useState } from 'react';
import { useInstall } from '../../lib/install';
import { shortcutPath } from '../../lib/shortcuts';
import { QrCode } from '../import/QrCode';

/** The last steps, on the button's page in the phone's browser. */
export function HomeScreenSteps({ android, share }: { android: boolean; share: string }) {
  return (
    <>
      {android ? <li><EllipsisVertical size={20} aria-hidden="true" /> Press the three dots.</li> : <li><Share size={20} aria-hidden="true" /> {share}</li>}
      <li><SquarePlus size={20} aria-hidden="true" /> Add to Home Screen.</li>
      <li><Check size={20} aria-hidden="true" /> Press Add.</li>
    </>
  );
}

export function PhoneSteps({ id }: { id: string }) {
  const { running, platform } = useInstall();
  const { os } = platform;
  const phone = os === 'iphone' || os === 'ipad' || os === 'android';
  const android = os === 'android';
  const path = shortcutPath(id), url = location.origin + path;
  const [copied, setCopied] = useState<boolean | null>(null);
  const copy = async () => {
    try { await navigator.clipboard.writeText(url); setCopied(true); } catch { setCopied(false); }
  };
  // In the phone's own browser the page is one press away: that press is the first step.
  if (phone && !running) {
    return (
      <div className="phone-steps">
        <ol>
          <li>
            <span>Press the blue key:</span>
            <a className="btn primary" href={path}><SquareArrowOutUpRight size={18} aria-hidden="true" /> Open my button</a>
          </li>
          <HomeScreenSteps android={android} share="Press Share." />
        </ol>
        <p className="phone-address">{location.host}{path}</p>
      </div>
    );
  }
  return (
    <div className="phone-steps">
      <p>{phone ? 'Copy the link and take it to your browser.' : 'Use your phone’s camera on this square.'}</p>
      {!phone && <QrCode text={url} label="QR code of the button’s page. Point your phone’s camera at it." />}
      {running ? (
        <input className="input" readOnly value={url} aria-label="Link to this button" onFocus={(e) => e.currentTarget.select()} />
      ) : (
        <a className="btn" href={path}><SquareArrowOutUpRight size={18} aria-hidden="true" /> {location.host}{path}</a>
      )}
      <button type="button" className="btn primary" onClick={() => void copy()}><Copy size={18} aria-hidden="true" /> Copy link</button>
      <p role="status">{copied === null ? '' : copied ? 'Link copied.' : 'Lumen couldn’t copy it. Hold on the link and copy it.'}</p>
      <ol>
        {!phone && <li><Camera size={20} aria-hidden="true" /> Open the link on your phone.</li>}
        {phone && <li><ClipboardPaste size={20} aria-hidden="true" /> Open {android ? 'Chrome' : 'Safari'}. Paste the link and go.</li>}
        <HomeScreenSteps android={android} share={phone ? 'Press Share.' : 'Press Share (Android: the three dots).'} />
      </ol>
    </div>
  );
}
