/** The phone guide: put Lumen on the Home Screen, tap by tap (docs/INSTALL-AND-SETTINGS.md §1 "The phone guide"). */
import {
  AlignLeft, ChevronDown, CircleCheck, Compass, Ellipsis, EllipsisVertical, House, Menu, Share, SquarePlus, type LucideIcon,
} from 'lucide-react';
import { confirmInstalled, OS_THING, type Platform } from '../lib/install';
import { phoneGuide, type GuideIcon, type GuideStep } from '../lib/phone-guide';
import { CopyLink } from './GetApp';

const ICON: Record<Exclude<GuideIcon, 'confirm'>, LucideIcon> = {
  lines: AlignLeft, dots: Ellipsis, 'dots-up': EllipsisVertical, menu: Menu, share: Share, more: ChevronDown, 'add-home': SquarePlus, home: House,
};

/** The button as it looks on the phone: its sign, or its word ("Add"). */
function Key({ step }: { step: GuideStep }) {
  if (step.icon === 'confirm') return <span className="guide-key" data-word>{step.name}</span>;
  const Icon = ICON[step.icon];
  return <span className="guide-key"><Icon size={22} strokeWidth={2} /></span>;
}

/** Where the first button is: the address bar at its edge of a little screen, the button lit. */
function Bar({ step }: { step: GuideStep }) {
  if (!step.bar || step.icon === 'confirm') return null;
  const Icon = ICON[step.icon];
  const lit = <span className="guide-bar-lit"><Icon size={18} strokeWidth={2.2} /></span>;
  return (
    <span className="guide-screen" data-edge={step.bar.edge} aria-hidden="true">
      <span className="guide-bar" data-at={step.bar.at}>
        {step.bar.at === 'left' && lit}
        {step.bar.at === 'middle' ? lit : <span className="guide-url">web address</span>}
        {step.bar.at === 'right' && lit}
      </span>
    </span>
  );
}

/** The numbered taps. Every one is on screen at once: the phone's own menus cover the page while you follow them. */
export function GuideSteps({ steps }: { steps: GuideStep[] }) {
  return (
    <ol className="guide-steps">
      {steps.map((s, i) => (
        <li key={i} className="guide-step">
          <span className="guide-n" aria-hidden="true">{i + 1}</span>
          <span className="guide-text">
            <span>{s.before} <strong>{s.name}</strong>{s.after && ` ${s.after}`}.</span>
            {s.hint && <span className="guide-hint">{s.hint}</span>}
          </span>
          {!s.bar && <span className="guide-pic" aria-hidden="true"><Key step={s} /></span>}
          <Bar step={s} />
        </li>
      ))}
    </ol>
  );
}

/** The guide for the phone in your hand, with the question that ends it: once it is there, nothing asks again. */
export function PhoneGuide({ platform }: { platform: Platform }) {
  const guide = phoneGuide(platform, navigator.userAgent);
  if (!guide) return null;
  if (guide.kind === 'in-app') {
    return (
      <div className="guide" data-testid="phone-guide" data-kind="in-app">
        <p className="getapp-lead"><strong>First open Lumen in {guide.browser}.</strong> You are inside another app now, and it can't put Lumen on your {OS_THING[platform.os]}.</p>
        <ol className="guide-steps">
          <li className="guide-step"><span className="guide-n" aria-hidden="true">1</span><span className="guide-text">Copy this link.</span><span className="guide-wide"><CopyLink /></span></li>
          <li className="guide-step">
            <span className="guide-n" aria-hidden="true">2</span><span className="guide-text"><span>Open <strong>{guide.browser}</strong> and paste the link at the top or bottom, where the web address goes.</span></span>
            <span className="guide-pic" aria-hidden="true"><span className="guide-key"><Compass size={22} /></span></span>
          </li>
          <li className="guide-step"><span className="guide-n" aria-hidden="true">3</span><span className="guide-text">Lumen shows you the next steps there.</span></li>
        </ol>
      </div>
    );
  }
  return (
    <div className="guide" data-testid="phone-guide" data-kind="steps">
      <p className="getapp-lead">Do these taps in order. It takes less than a minute.</p>
      <GuideSteps steps={guide.steps} />
      <div className="guide-end">
        <p className="guide-ask">Is Lumen on your Home Screen now?</p>
        <button className="btn primary large" onClick={confirmInstalled}><CircleCheck size={18} aria-hidden="true" /> Yes, it's there</button>
        <p className="guide-hint">Open it from there from now on.{platform.os !== 'android' && ' The first time, it may ask you to sign in again.'}</p>
      </div>
    </div>
  );
}
