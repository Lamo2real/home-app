# Light modes

From the owner (2026-12-13): "I want to be able to add multiple modes, like a cinema mode, and I should be able
to set my own settings of the lamps for that, like the Kelvin and the brightness. And I should be able to name
these modes as well: cinema, daylight, night, work at evening, late night work, deep work, reading, friends
over, anything."

Contract: CONTRACT.md v1.8. A mode is a custom `AppScene` (`builtIn: false`) stored by the existing
`/api/scenes` routes. Code: `web/src/lib/modes.ts` (pure, `web/test/modes.test.ts`), `web/src/ui/ModeEditor.tsx`,
the Scenes page in `web/src/ui/Pages.tsx`, validation in `api/src/home_api/models.py` and `routes/layout.py`.

## What the owner sees

The **Scenes** tab:

- **New scene** opens the editor. **Keep this light**, the last of the ready-made cards, names and saves how the lights are now in one step.
- **Showing now: Cinema** under the title, and the mode's card lit up, when the lamps show a mode.
- **Your scenes** (only once there is one): one card per scene. Tap it to switch; the pencil (**Change Cinema**) opens the editor.
- **Ready-made**: Lumen's built-in scenes: one tap and they are on. They stand before the ideas.
- **Ideas**: Cinema, Reading, Deep work, Evening work, Late night work, Friends over, Night, Daylight. One tap on its raised
  **Add** key adds it as a mode (with the success sound); it then leaves Ideas and can be changed like any other.
- The room chips at the top still decide where a tap applies: the whole home, or one room's part of the mode.

## The editor

- **Name**: free text, 1 to 40 characters. Save stays off until there is one ("Give your mode a name first.").
- **Use how my lights are now**: fills every room and lamp from the lights as they are, keeping the name.
- **Which lights?**: **Whole home, all the same** (one setting for every lamp) or **Room by room**.
- Room by room, each room is **Leave alone**, **Whole room** (one setting) or **Each lamp** (a switch per lamp:
  off means that lamp is left alone, on shows its own setting). Lamps that are in no room are one more group,
  **Lamps in no room**, with **Leave alone**, **All of them** or **Each lamp**. As **All of them**, when no room
  or lamp is left alone, its setting is saved as the mode's `default`, so it also reaches lamps put in no room
  later; otherwise those lamps are named one by one. So an idea such as Cinema, opened and saved again, still
  reaches every lamp it did, a lamp in no room by the TV still off.
- A setting is: **On/Off**; **Brightness** 0–100 %; **Warmth** 2000–6500 K. Brightness has a slider
  and an exact number field with − and +. Warmth is as on a lamp's own panel: a word ("Warm white") over a slider
  drawn warm to cool in the real colours, between a candle and a snowflake; the exact kelvin is a number field
  behind **Details**. Typed values outside the range are made the nearest end, and say so. A lamp that has one
  white only greys the warmth out.
- **Leaving without saving**: when nothing was changed, the X, Escape and a press beside the card close it. When
  something was, a press beside the card does nothing, and the X and Escape ask first ("Throw this scene away?",
  "Throw your changes away?"), with **Go back to my scene** as the big, safe key.
- **Try it** sends the draft to the lights without saving. **Save** saves. When editing: **Duplicate** saves a
  copy ("Cinema copy") and opens it; **Delete** asks first ("Delete the mode “Cinema”?", "You can't get it back.").
- Every control is at least 48 px; the default arrow cursor; success Screen Tap, error Double Buzz.
- **Drawing:** `docs/drawings/modes.html` (UI-MD-001: the editor, its fields, room groups and footer, the
  Your modes and idea cards; `modes.png`) and the motion film `docs/drawings/modes-motion.html`. It flags one
  deviation: the room name in a room group keeps the browser's default heading margin.

## Warmth

Kelvin in the exact field, mirek in the contract: `mirek = round(1 000 000 / K)`, clamped to 153..500. Shown back to the
nearest 10 K below 4000 K and 50 K above (one mirek is 20–40 K up there), so every value the slider can make
reads the same after save and reopen (2200 K → 455 → 2200 K).

## Ideas

| Idea | Brightness | Warmth | Also |
| --- | --- | --- | --- |
| Cinema | 10 % | 2200 K | lamps within 2 m of a TV in the layout are off |
| Reading | 80 % | 3000 K | |
| Deep work | 100 % | 5000 K | |
| Evening work | 80 % | 3500 K | |
| Late night work | 50 % | 2700 K | |
| Friends over | 60 % | 2700 K | |
| Night | 5 % | 2000 K | |
| Daylight | 100 % | 5500 K | |

Each is the whole home at that setting (`default`), so it also reaches lamps that are in no room.

## Hue calls

The Hue Remote API allows 50,000 calls a day; polling already uses up to ~14,400 and the daylight worker 400.
Tapping a mode (`planScene` with the home as it will be once pending commands land):

- a lamp already showing its target is skipped;
- a room whose lamps all resolve to one target is one `grouped_light` call (none if all are already there);
- other lamps are one call each; every command fades over 600 ms.

So a whole-home mode costs at most one call per room, and tapping the mode that is already showing costs none.

## Storage

Modes are stored for the household (`HOME#default` / `SCENE#<id>`, DynamoDB), so every signed-in device sees
the same ones. At most 100; the API refuses a 101st with 409 `too_many_scenes`, and the page says so and hides
New scene and Ideas.
