# The owner's buttons, Keep this and Undo

Home, the room's sheet, "My buttons", the All lamps switch, the Undo bar and a button's own page (CONTRACT.md "v1.29").
On screen a shortcut is a **button**. Drawing: `docs/drawings/hue-w1.html`.

## My buttons

`ui/home/ShortcutTiles.tsx` (`where="home"`), a plate 72 px high right over the shelf of scenes, `aria-label="My buttons"`.

- **All lamps** first (`ui/home/AllSwitch.tsx`): on while any lamp is on. Left out when `prefs.allSwitchHidden`.
- Each pinned button: its light's glass (a scene: its colour; one that turns lamps off: the power sign), its name, and
  "40 % · 2700 K", "Scene" or "Off". A button that still has the name it was given shows the room's name, for the line
  under it says the rest. Blue while the lamps are what it asks for (`buttonShows`, `lib/buttons.ts`).
- **New button** last. The row scrolls sideways.
- A computer's keys 1 to 9 press the first nine, on Home only, while no field, dialog, panel or walk has the keyboard.
- As wide as the shelf, and the home in 3D stands clear of it (`ui.row`, engine/camera-fit.ts). On a screen too short
  for both, the home keeps its size and the row lies over its foot (`HOME_LEAST`).
- While the owner's buttons can't be read there is a **Try again** tile, and no built-in one stands in for them.
- Not shown while walking, while things are moved, in the tour, the opening, on a phone held sideways, on a phone with a
  panel open, or on a window 700 px high or less with a panel open.

With `where="scenes"` it is the Scenes page's section: every button (with **I'm leaving** and **I'm home**, which can be
changed and moved, not deleted), **New button** and **Change** / **Done**. In Change each has Change, Delete (at once,
with Undo), Earlier, Later and a **Show on Home** switch.

A button says it is done only once it is: a press that is refused says nothing but the reason.

## Changing a button

Name, **Show on Home**, and **Change what it does** (`ui/room/ButtonDoes.tsx`): a light or a scene, which room, **Lights
off**, **Use the light now**, how bright, how warm. No lamp changes until the button is pressed. A name Lumen gave follows
the change; one you typed stays.

## Put on my phone

`ui/room/PhoneSteps.tsx`. In a phone's browser tab the first step is the key **Open my button**, then the pictured
steps; the button's page says them again (`ui/GoPage.tsx`). Right after **Keep this**, that key's place holds **Put on
my phone**. Inside the
installed app or the desktop app it is never a link (it would open in the same window, switch the lamps and have no
Share key): **Copy link**, then paste it in the phone's browser. A computer also shows a QR code for the phone's camera.

## The room's sheet

`ui/room/RoomSheet.tsx` (`store.setGroup`), in `ui/RoomView.tsx` on Home (`variant="home"`); `variant="page"` is the light
alone, for a room's own screen and a new button.

The number shown is the mean of the lamps that are on. A Kelvin asked for stays the number shown while every lamp is as
near to it as it can get (`roomLight`). What a lamp can't do is greyed with the reason. A room that is on the floor plan
and not in Hue keeps its keys (sent lamp by lamp), and Keep this says why it can't.

## Keep this, and a new button

`ui/room/KeepSheet.tsx` takes the place of the light in the same plate: a preview, the name (filled in, 40 letters at
most), **Save**. At 50 buttons Save is greyed: "You have 50 buttons. Delete one first." After saving from a room,
**Put on my phone** shows the button's address and three pictured steps.

`ui/room/NewButton.tsx`: "Which room?" (each room's photograph, and Whole home), then that room's light, then Keep this.
Six presses in all.

From a scene: **More**, then **Make a button** (a Hue app scene has the key on its card), then **Save**. With a room
picked on Scenes the button is for that room.

On a phone held upright the row is not on Home itself: it is under the scenes, in the sheet the bar's middle key opens (docs/LOOK.md "A calm Home").

## Undo

`ui/UndoBar.tsx`, one plate with `role="status"`: what changed, and **Undo**. Whoever changes something says it with
`noteUndo` (`ui/undo-note.ts`); a lamp change nobody put into words reads "Lamps changed." It stays until the next
change, another tab, or ten seconds, and waits behind a message. After Undo it reads "Put back." It is a small key in a corner,
never in the middle. Phone: on Home in the right corner of the top row, which is kept free; on the other pages in the right corner above the tabs, where the
page and a lamp's sheet get room to scroll their last keys above it. A phone shows only **Undo**; the words are read aloud.
Computer: bottom right, with the words, or bottom left while the install card or the update note is there. Away from Home it moves
to the top when it would otherwise lie on the control just pressed.

## A button's own page

`ui/GoPage.tsx` at `/go/<id>`. In a browser tab one key, **Turn on** (**Turn off** for a button that turns lamps off).
Opened as the installed app it runs at once and says "Done", with Undo, the key again and Open Lumen; brought back by the
phone without loading, it reads the lamps and runs again. The page and its Home Screen icon take the button's name. An
id that is gone: "This button is gone." Buttons that can't be read: **Try again**. Nothing runs before the home is loaded.

## Room cards

`ui/home/RoomCards.tsx`: a tap turns a room on or off, a drag sideways dims it, the arrow keys too. A zone or a group is
marked "Group". **Open** goes to its screen.

## Taps (a phone / a computer)

| Job | Taps |
|---|---|
| All lamps off or on | 1 / 1 |
| Press a button | 1 / 1, or its number key |
| Undo | 1 / 1 |
| A room on or off | 2 / 1 |
| A room to 40 % and 2700 K | 3 / 3 |
| A room to 3150 K typed | 7 / 3, with typing and Return |
| A room to 35 % typed | 5 / 3, with typing and Return |
| A room's colour | 3 / 3 |
| Keep this room's light, from the open room | 2 |
| A new button from nothing | 6 / 6 |

Tests: `web/test/buttons`, `room-sheet`, `shortcut-tiles`, `phone-steps`, `undo-bar`, `go-page`; `web/e2e/hue-shortcuts.spec.ts`.
