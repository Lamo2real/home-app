# Sounds and the cursor

## Cursor: always the default arrow

The owner wants one cursor that never changes. Everywhere in Lumen the mouse cursor is the default
arrow:
- on buttons, links, rows, tabs and tiles
- on the 3D view and the Plan
- while dragging, resizing or orbiting
- on disabled controls

- in text and number fields: the blinking line in the field shows where you type
- on every page, map and pop-up

There is no exception (the owner, 2026-12-25: "the pointer should never change … nowhere"; until then text fields had the
typing I-beam).

**Walking on a computer** (docs/WALK.md "Moving") the mouse is locked to the view, so you can turn round and round, and a
browser hides its arrow while it does that. Lumen draws the same arrow, still, in the middle of the view, its tip on the spot
a click acts on: black with a white edge on a Mac, white with a black edge elsewhere. The lamp it points at gets the line round
it and its name; the arrow stays as it is. Esc, another window or a sheet brings the computer's own arrow back, and the drawn one goes.
Not in Lumen's hands: the size and colour set in the computer's own settings, and the computer's own pointer while a file is dragged in from another app.

How:
- One global rule in `web/src/styles/base.css`: `*, *::before, *::after { cursor: default !important; }`. No other `cursor:` in
  the CSS and no JS write to `style.cursor`.
- `web/src/lib/pointer.ts`: the browser's own drag of a link, a picture or marked words is stopped, and so is
  scrolling with the middle button (Windows): both bring their own pointer.
- `web/e2e/sounds-cursor.spec.ts` looks at every element of every page, while dragging on the Plan and in a number field.

### What answers instead

What you point at shows it, and shows the press (`web/src/styles/respond.css`):
- Pointed at: a control gets a little darker by day and lighter at night; a blue one gets lighter; a plain row gets a soft
  face; a switch, a slider's cap, the compass and a field get a soft ring.
- Pressed: it gives way a little, at once. A slider's cap and the compass get a blue ring.
- While walking, a press shows on the name of the lamp in the middle.
- No glints or sweeps. A finger does not point, so a phone shows only the press.

## Click sounds

Chosen by the owner on 2026-12-25 (before that: "Droplet" and "Step down"):
- **Click: "Screen Tap".** Two layers at once:
  - a sine at 1200 Hz, 0.035 s, peak gain 0.5
  - noise through a band-pass filter at 3000 Hz (Q 2), 0.012 s, peak gain 0.3
- **Failed click: "Double Buzz".** A square tone at 150 Hz, gain 0.3, twice: at 0 for 0.08 s and at 0.11 s for 0.1 s.

Each sound is made live with Web Audio. There are no audio files. The envelope for every layer is:
- start at 0.0001
- exponential ramp to the peak over 2 ms
- exponential ramp back to 0.0001 at the end

Overall gain is volume² at a default volume of 0.7, so 0.49.

### One place for every click

`startClickSounds()` in `web/src/lib/sound.ts`, called once in `main.tsx`, listens on the window. No button is wired by hand,
and a new one has its sound from the start. A click, with a finger, the mouse, keys or a gamepad, on:
- a button, a link, a switch, a tab, a menu item, a list or tick choice, a fold-out title: Screen Tap. Choosing in a drop-down too.
- one that is greyed out (`disabled` or `aria-disabled`): Double Buzz
- a form the browser refuses: Double Buzz

A slider and a place to type have no click sound. What is pressed but is no control by itself (a room on the import picture, a
house on the map) is marked `data-press`.

`playSound('error')` is called where the app finds out that something failed or is refused: a lamp that can't be reached, a
save that fails, a value that can't be used, a sign-in or network error. `playSound('success')` is for what happens without a
button: a lamp clicked in the 3D view or with a key, a drag on the Plan, a photo that arrives from the phone.

### One sound an action

- A sound starts 20 ms after it is asked for. A failure within 100 ms takes the tap back, so a click that fails straight away is
  only a Double Buzz. One that fails later (the bridge says no) is a tap, then a buzz.
- "It worked" within 2 s of a click that was heard plays nothing: the tap was its sound. The next press ends that, and so does picking a file.
- A failure while the button went down (a field left with a value that can't be used) is heard alone: its click adds no tap.
- The same sound plays at most once every 60 ms.
- Errors in audio are swallowed; sound never breaks the app. The `AudioContext` is made on the first press (iOS needs that).

### Setting

**Settings → Me → Sounds** has:
- **A big on/off switch.** On by default.
- **A volume slider from 0 to 100 %.** Default 70 %.
  - Gain is (volume/100)².
  - It is a large, easy-to-grab slider, at least 44 px tall.
  - It shows the number as "70 %".
  - Moving it previews the tap, throttled to once every 150 ms while dragging.
  - Arrow keys move it in steps of 5.
  - The slider is greyed out and inert while sounds are off.
- **Play-sample buttons** for both sounds.

All of it is remembered per device in `localStorage` (`lumen.sound` = `{ on: boolean, volume: 0..100 }`).
The setting takes effect immediately for the next sound.
