# Sounds and the cursor

## Cursor: always the default arrow

The owner wants one cursor that never changes. Everywhere in Lumen the mouse cursor is the default
arrow:
- on buttons, links, rows, tabs and tiles
- on the 3D view and the Plan
- while dragging, resizing or orbiting
- on disabled controls

There are two exceptions:
- Text inputs, number inputs and textareas keep the typing I-beam so the owner can see where they type.
- Walking inside a room on a computer (docs/WALK.md "Moving"), the mouse is locked to the view: the browser hides
  the arrow and the dot in the middle of the view is the pointer, so the view can turn round and round. The owner
  approved this on 2026-12-17. Esc, another window or a sheet brings the arrow back. Lumen never sets a cursor
  itself for this (no `cursor:` in CSS, no `style.cursor` in JS): hiding it is the browser's part of Pointer Lock.

How:
- A global rule in `web/src/styles/base.css`:
  - `*, *::before, *::after { cursor: default !important; }`
  - `input:not([type=range]):not([type=checkbox]):not([type=radio]):not([type=color]), textarea, [contenteditable=true] { cursor: text !important; }`
- Remove every other `cursor:` declaration in the CSS.
- Remove every JS write to `style.cursor`, for example in the engine or the Plan canvas.
- An e2e test asserts the computed cursor is `default` on a sample of interactive elements, the 3D
  canvas and the Plan canvas, including while dragging on the Plan. It also asserts the cursor is `text`
  in a number field.

## Click sounds

Chosen by the owner from 50 candidates (artifact "Lumen click sounds"):
- **Success: "Droplet".** A sine wave sliding from 900 Hz to 1700 Hz (exponential), starting at 0, lasting
  0.05 s, peak gain 0.45.
- **Error: "Step down".**
  - A sine at 440 Hz, starting at 0, lasting 0.09 s, gain 0.35.
  - Then a sine at 330 Hz, starting at 0.10 s, lasting 0.16 s, gain 0.35.

Each sound is made live with Web Audio. There are no audio files. The envelope for every layer is:
- start at 0.0001
- exponential ramp to the peak over min(4 ms, dur/4)
- exponential ramp back to 0.0001 at the end
- stop 20 ms later

Overall gain is volume² at a default volume of 0.7, so 0.49.

`web/src/lib/sound.ts`:
- `playSound('success' | 'error')`
- One lazily created `AudioContext`, created and resumed on the first user gesture (iOS needs it inside
  the gesture).
- A small throttle: the same sound plays at most once every 60 ms, so a slider drag doesn't machine-gun.
- Errors in audio are swallowed; sound never breaks the app.
- Respects the user setting, `prefers-reduced-motion` does not apply.

### When each plays

Success plays on a tap that does what was asked:
- a lamp or room toggled
- a scene applied
- a time-of-day choice
- a Plan edit committed: add, delete, undo, redo
- Settings saved
- the Hue connection completed
- the app installed

It plays once the action is sent and accepted locally (optimistic). When the bridge later confirms, it
does not play again.

Error plays when something fails or is refused:
- a lamp command fails (the CONTRACT §3 failed state)
- a save is refused
- an out-of-range value is typed
- an invalid Plan placement
- a sign-in failure
- a network error toast

Plain navigation plays nothing: tabs, back, opening a settings row and selecting things. That keeps it
calm.

### Setting

**Settings → Me → Sounds** has:
- **A big on/off switch.** On by default.
- **A volume slider from 0 to 100 %.** Default 70 %.
  - Gain is (volume/100)².
  - It is a large, easy-to-grab slider, at least 44 px tall.
  - It shows the number as "70 %".
  - Moving it previews the success sound, throttled to once every 150 ms while dragging.
  - Arrow keys move it in steps of 5.
  - The slider is greyed out and inert while sounds are off.
- **Play-sample buttons** for both sounds.

All of it is remembered per device in `localStorage` (`lumen.sound` = `{ on: boolean, volume: 0..100 }`).
The setting takes effect immediately for the next sound.
