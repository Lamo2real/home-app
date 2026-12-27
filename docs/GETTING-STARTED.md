# Getting started

A new person does every step themselves, with nobody to call. The app walks them through it in order, in plain
words, one step at a time. Nothing in the contract changes: this is all in the web app and the invite email.

## The journey, and where people got stuck

| # | What happens | Where it used to go wrong | What is there now |
|---|---|---|---|
| 0 | The invite email arrives | Not sure what to do; the password is a long word chain that is easy to mistype | The email shows the 3 sign-in steps, then the same 4 steps the app shows. Sign-in says to copy the password if it is wrong |
| 1 | First sign-in, choosing a password | A password older than 7 days is refused, and "ask whoever invited you" was all it said | The screen says exactly what to press (Settings, People, Send invite again) and copies a message to send |
| 2 | (Optional) a code from an authenticator app | Not asked unless the owner turned it on | Unchanged |
| 3 | Connect the lights (Philips account, the bridge) | Six steps came first and around it, and it was not clear which one mattered; "not found" errors named codes | One big key that goes straight to Philips, one line under it. Each failure says what happened and what to check |
| 4 | Everything after that | A person thought Lumen did not work until every step was ticked | "Your lamps work." and **Try them**. The other three are there if you like |

## The checklist

Settings → **Getting started** is the first row for anyone with a real home. A chip on the Home screen
(**Start here**) opens it. A first sign-in without a bridge lands on Getting started instead of Settings.

Four steps, always in this order:

1. **Connect your lights** (the only one that is needed)
2. **Make your rooms**
3. **Say where you live**
4. **Put Lumen on this device**

The first step is on its own plate. Until the lights are connected it has one big key, **Connect my lights**, with
one line under it: "You need the Hue Bridge, the small white box. Sign in with your Hue app account, then press
Accept." Once they are connected it says **Your lamps work.** with one big key, **Try them** (to Rooms). A bridge
with no lamps says so instead, with **Find new lamps** (to My lights).

The other three stand under **Make it look like your home, if you like**: quiet rows, each one a key to its page,
with a tick and "Done" once it is so. Nothing counts them as something still to do: there is no "3 of 4" and no
progress bar, and the Settings row says only **Connect your lights** or **Your lamps work**.

**The chip** is there until the lights are connected, and then it goes. **Skip this step** (on the first step) and
**Hide the reminder on Home** put it away too; a skipped step says "Skipped", never "Done", and **Bring it back**
undoes it. The Screen Tap plays when a step becomes done, never on the first look.

**Connect my lights** in the list asks the API for the Philips address and goes there (in the new-person demo it
connects the pretend bridge). If the address cannot be had, Double Buzz, and My lights opens, which says what is
wrong. Back from Philips, My lights has **Try them**.

Installing stays encouraged as before: its pop-up, chip and side-bar button are not part of this list.

### How a step is known to be done

From what is true (`web/src/lib/setup.ts`), not from clicks:

| Step | Done when |
|---|---|
| Connect your lights | the API says the bridge is linked |
| Make your rooms | the layout has walls and rooms and they are not the untouched sample (saving a place or a lamp does not count) |
| Say where you live | the home has a place (north is not needed) |
| Put Lumen on this device | installed, running as an app, or the desktop app |

Kept on this device per person (`lumen.setup.<sub>`): a skipped step, and whether the chip was put away. A new
sign-in on a shared device starts fresh.

### North

North is for later: the sun is right once north is, but no step waits for it. The compass on the Plan turns when its
needle is dragged (8 px or more) or with the arrow keys. A tap on it turns nothing: it shows one line for 5 s, "Drag
the needle until N points north." (before a place is saved: "Say where you live first.").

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

Settings → Help is written for an eight-year-old: the invite email first, then the steps in the order of the list,
then what goes wrong. The same words are in this file.

## Demo for a new person

`/?demo=1&new=1` is the demo as a new person sees it: the pretend bridge is **not** connected until
**Connect my lights** is pressed, the plan is the sample, and no place is set. **Try them** shows its pretend lamps. Everything else in the checklist is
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

`api/src/home_api/mail.py` lists the four titles after the three sign-in steps. `api/tests/test_mail.py` reads
`web/src/lib/setup.ts` and fails if the two lists ever differ.
