# Getting started

A new person does every step themselves, with nobody to call. The app walks them through it in order, in plain
words, one step at a time. Nothing in the contract changes: this is all in the web app and the invite email.

## The journey, and where people got stuck

| # | What happens | Where it used to go wrong | What is there now |
|---|---|---|---|
| 0 | The invite email arrives | Not sure what to do; the password is a long word chain that is easy to mistype | The email shows the 3 sign-in steps, then the same 6 steps the app shows. Sign-in says to copy the password if it is wrong |
| 1 | First sign-in, choosing a password | A password older than 7 days is refused, and "ask whoever invited you" was all it said | The screen says exactly what to press (Settings, People, Send invite again) and copies a message to send |
| 2 | (Optional) a code from an authenticator app | Not asked unless the owner turned it on | Unchanged |
| 3 | Put Lumen on this device | The idea of installing was only a pop-up that went away | Step 1 of the list, with the "Show me how" page for this device. Can be skipped |
| 4 | Connect the lights (Philips account, the bridge) | "Not found" errors named codes; no way to know what to check | Each failure says what happened and what to check, in three short lines. A bridge with no lights has its own message |
| 5 | Say where the home is, and which way is north | The sun was wrong with no hint why | Step 3; it is done only when the place is set **and** the compass was turned or confirmed |
| 6 | Draw the floor plan | The first plan is a sample, easy to take for "my home" | Step 4 says it is an example; two ways: draw it, or take photos and let Lumen draw it |
| 7 | Put the lamps in their rooms | Lamps wait in a picker, nothing said they were missing | Step 5 is done only when every Hue light has a lamp in a room |
| 8 | Try a scene | Nobody told them it was there | Step 6 |

## The checklist

Settings → **Getting started** is the first row for anyone with a real home. A round chip on the Home screen
(**Step 3 of 6**) opens it. Both are there until the four core steps (lights, place, plan, lamps) are done or
skipped; then the chip goes. The list stays in Settings, and shows "Everything is done".

Six steps, always in this order:

1. **Put Lumen on this device** (install; skippable)
2. **Connect your lights**
3. **Say where your home is**
4. **Draw your floor plan**
5. **Put your lamps in their rooms**
6. **Try a scene**

The list shows a numbered mark for each step, a tick when it is done, and "You are here" on the first step that is
neither done nor skipped. Only that step is open: its why line, one big button, and **Skip this step**. A skipped
step shows "Skipped" and **Bring it back**. The Screen Tap plays when a step becomes done, never on the first look.

### How a step is known to be done

From what is true (`web/src/lib/setup.ts`), not from clicks:

| Step | Done when |
|---|---|
| Put Lumen on this device | installed, running as an app, or the desktop app |
| Connect your lights | the API says the bridge is linked |
| Say where your home is | the home has a place **and** north is set or confirmed |
| Draw your floor plan | the layout has walls and rooms and they are not the untouched sample (saving a place or a lamp does not count) |
| Put your lamps in their rooms | the plan is drawn and every Hue light has a lamp in one of its rooms |
| Try a scene | a scene or mode was applied (kept per person on this device; the only click-based one) |

Kept on this device per person (`lumen.setup.<sub>`): the skipped steps, whether the chip was put away, and that a
scene was tried. A new sign-in on a shared device starts fresh.

A person whose home is already set up never sees the chip, even if they never tried a scene: it waits only on the
four core steps. A first sign-in without a bridge lands on Getting started instead of Settings.

## When something goes wrong

- **Forgot password:** the sign-in page's "Forgot password?" sends a code (unchanged, it already worked).
- **Invite older than 7 days:** Cognito cannot send a new first password to someone who never signed in, and no
  screen can fix it from the new person's side. The sign-in says what to ask for, and **Copy a message to send
  them** puts the sentence on the clipboard. The owner presses **Send invite again** in Settings → People.
- **Hue link failed** (`?hue=error&reason=…`): three short checks (bridge plugged in, online, same Philips account as
  the Hue app). `access_denied` and a timeout have their own sentence. The code stays under "Details".
- **Bridge connected, no lights:** says to add a light in the Hue app, with **Check again**.
- **A home that is not theirs:** Help says to look under Me, and that the first plan is only an example.

## Help

Settings → Help is written for an eight-year-old and lists the steps first, in order (1. the email … 7. a scene),
then what goes wrong. The same words are in this file.

## Demo for a new person

`/?demo=1&new=1` is the demo as a new person sees it: the pretend bridge is **not** connected until
**Connect my lights** is pressed, the plan is the sample, and no place is set. Everything else in the checklist is
real code. `/?demo=1` alone is unchanged and shows no checklist. e2e walks it in `web/e2e/getting-started.spec.ts`.
This one keeps nothing: it starts anew each time it is opened.

## The demo

`/?demo=1` (`web/src/providers/demo.ts`). A lamp that is off remembers how bright it was (60 %), as a real one does, so the
big switch of a dark room gives light at the first press. The scenes made and the plan as it was changed are kept on this
device (`localStorage`: `lumen.demo.scenes`, `lumen.demo.layout`) and are there after a reload; which lamps are on is not.
On a new device it is always the same demo home. **Start the demo again…** (Settings → My lights) asks first, then puts
all of it back. What was kept goes too when somebody else signs in on the device (docs/PEOPLE.md "On a shared device").

## Rules the UI keeps

48 px targets, one arrow cursor, Screen Tap for a step done and Double Buzz for an error, no glints. The spec sheet is
`docs/drawings/getting-started.html` (motion: `getting-started-motion.html`).

## The invite email

`api/src/home_api/mail.py` lists the six titles after the three sign-in steps. `api/tests/test_mail.py` reads
`web/src/lib/setup.ts` and fails if the two lists ever differ.
