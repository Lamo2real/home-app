# Walk inside a room

Stand in your own room, at eye height, and see how the lamps light it, the way you would in a game.
Code comments cite this file as `docs/WALK.md`.

**Drawing:** `docs/drawings/walk.html` (UI-WK-001: the computer and phone layouts, centre dot, lamp name card, hint, help button, top bar chips and phone stick; `walk.png`) and the motion film `docs/drawings/walk-motion.html`.

## Getting in

| How | Where you stand |
|---|---|
| Double-click (computer) or double-tap (phone) a room in the 3D view | Where you tapped, facing into the room |
| The **Walk in** button in the top bar, once a room is chosen | The middle of the room, facing its longest side |

A spot that is inside a piece of furniture, a wall or outside the room is moved to the nearest free spot in
that room. Walking is not offered while arranging (Move), and not on a home with no walls.

## Moving

| | Computer | Phone and tablet |
|---|---|---|
| Look around | Drag on the view (the arrow cursor stays: docs/SOUNDS-AND-CURSOR.md) | Drag anywhere on the view, with the other thumb on the stick if you like |
| Walk | W A S D, or the up and down arrows | The round stick bottom-left |
| Turn without the mouse | The left and right arrows, or Q and E | Drag |
| Walk faster | Hold Shift | Push the stick all the way |
| Turn a lamp on or off | Click it, or put it under the dot in the middle (which names it) and press Enter | Tap the lamp |
| Leave | Esc, or **Leave** | **Leave** |

- Eye height 1.6 m, walking speed 1.4 m/s, 2.8 m/s with Shift. Nobody's head bobs: no sway, no bounce.
- You walk through doors, never through walls, windows or furniture taller than 15 cm (a rug is walked on;
  a TV on the wall, a shelf or a mirror is not in the way). You may walk into the next room through a door; the
  top bar then names the room you are in.
- Looking up or down stops 80° from level.
- The scene bar stays, so you can try every scene from where you stand. In a room no Hue room is linked to, it
  stays too, with a short note that its scenes change the whole home.
- The name under the dot says whether the lamp is on, and "Can’t reach this lamp" when Hue can't reach it; such a
  lamp is not switched (the error sound plays), the same as in the light panel.
- The view is wider when you walk in (70° instead of 32°), the walls are full height (no dollhouse cut), and the
  rooms get a ceiling that the lamps light.

- Walking keys are not read while a text field, a menu or a dialog has the keyboard (the time-of-day menu keeps
  its arrows). On a Mac, pressing Cmd drops every held key, since the Mac never says when they are let go.
- Keyboard and screen readers: walking in moves the keyboard to the view (W A S D and Enter work at once), the lamp
  under the dot is read out as it changes, and leaving puts the keyboard back on **Walk in**.

## Motion

Going in, the camera glides from the dollhouse view down to your eyes in 0.9 s while the view widens; leaving
glides back to the room from above. With Reduce Motion on, both are instant. The engine draws only while you move,
look or a lamp fades: standing still costs nothing (CONTRACT §6).

## Words

- Hint, shown for 6 s after walking in, and again on the **?** button: computer "Drag to look around. W A S D to
  walk. Click a lamp, or press Enter, to turn it on or off. Esc to leave."; phone "Drag to look around. Use the
  stick to walk. Tap a lamp to turn it on or off."
- Top bar: the room's name and **Leave**.

## Views out of the windows

Windows with photos show the owner's own view through the glass while walking; a tap on the glass opens a card
to add or see them (docs/WINDOW-VIEWS.md).

## Files

- `web/src/lib/walk.ts`: pure walking rules (where you start, how far a step goes, what is in the way). Tested in
  `web/test/walk.test.ts`.
- `web/src/engine/index.ts`: `walk`, `leaveWalk`, the walk camera, keys, drag to look, the ceiling.
- `web/src/ui/Walk.tsx`: the stick, the hint, the lamp name under the dot.
- `web/e2e/walk.spec.ts`.
