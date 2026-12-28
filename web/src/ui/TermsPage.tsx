/**
 * `/terms` (docs/SIGNUP.md "Terms and privacy"): public, no sign-in. What is collected, the email deal, how to stop and
 * how to delete, in words a child can read. A draft until the owner has checked it. Every line is a fact about the app:
 * a change to what is kept, or who gets it, changes this page.
 */
import { useEffect } from 'react';
import { CONSENT_WORDING } from '../lib/consent';
import { BrandMark } from './BrandMark';

export function TermsPage() {
  useEffect(() => { document.title = 'Terms and privacy, Lumen'; }, []);
  return (
    <main className="splash auth">
      <div className="auth-glow" aria-hidden />
      <article className="splash-card auth-card terms-card">
        <BrandMark />
        <h1 className="splash-title">Terms and privacy</h1>
        <p className="auth-notice"><span><b>Draft.</b> This page is not finished and can still change.</span></p>

        <h2>The deal</h2>
        <p>{CONSENT_WORDING}</p>

        <h2>What Lumen keeps about you</h2>
        <ul>
          <li>Your name and your email.</li>
          <li>Your password, scrambled so that nobody can read it.</li>
          <li>That you ticked the box, when, and the words you saw.</li>
          <li>Your home: your floor plan, rooms, lamps, scenes and settings.</li>
          <li>Where your home is, if you tell Lumen. It is for the sun and the weather.</li>
          <li>Pictures you add. The ones Lumen only needs to read are deleted after 30 days. Your floor plan picture and your room and window photos stay until you delete them.</li>
          <li>What you type in Tell me a mood, and the idea you get back. They are deleted after about a day.</li>
          <li>A key to your Hue lights, if you connect them. Lumen never sees your Hue password.</li>
          <li>Notes of what Lumen did and what went wrong, to fix faults. They are deleted after 30 days.</li>
        </ul>
        <p>This phone or computer also remembers that you are signed in, your choices and parts of your home, so Lumen works well. Signing out removes your home from it. The app has no adverts and no trackers.</p>

        <h2>Who can see it</h2>
        <p>The person who runs Lumen sees your name, your email, when you signed up and if you get the emails. They also look after the computers Lumen runs on, so they can reach everything Lumen keeps there, your floor plan and photos too.</p>

        <h2>Other companies that help</h2>
        <ul>
          <li><b>Amazon Web Services</b> runs Lumen’s computers, in Sweden, and sends the emails with your codes and passwords.</li>
          <li><b>Claude</b>, an AI made by Anthropic and run by Amazon, reads your floor plan and photos when you ask Lumen to draw your home. When you use Tell me a mood, it reads the words you type, the names of your rooms and lamps, and what each lamp can do. This can happen outside the EU.</li>
          <li><b>Philips Hue</b> switches your lamps, if you connect them.</li>
          <li><b>Open-Meteo</b> tells the weather. It gets your place, rounded to about 1 kilometre.</li>
          <li><b>OpenStreetMap</b>, <b>Overpass</b> and <b>Esri</b> give the maps, the buildings and the pictures from above. They get the address you search for, the place you look at and where your home is.</li>
          <li><b>GitHub</b> keeps the app you can download for a computer. Lumen asks it which one is newest.</li>
        </ul>
        <p>Your phone or computer talks to some of them itself. Like any website, they then see its internet address (IP).</p>

        <h2>How to stop the emails</h2>
        <p>In Lumen, open <b>Settings</b>, then <b>Stop emails</b>. Lumen has not started sending news and offers yet. When it does, each of those emails will have a link to stop them.</p>
        <p>Then Lumen stops working for you until you tick the box again. Your home stays saved.</p>

        <h2>How to delete everything</h2>
        <p>In Lumen, open <b>Settings</b>, then <b>Me</b>, then <b>Delete my account</b>. The same button is on the screen with the box.</p>
        <p>Your name, email, home, photos and the Hue key are deleted. Spare copies can keep them for up to 35 days. Your real lamps stay as they are.</p>

        <p>If you came here from Lumen, close this page to go back.</p>
        <a className="auth-demo" href="/">Open Lumen</a>
      </article>
    </main>
  );
}
