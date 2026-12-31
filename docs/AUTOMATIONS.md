# The Clock (automations)

Lamps that change by themselves. On screen it is always **Clock**, never "automation". Shapes, limits and routes are in
`CONTRACT.md` "v1.29 Automations"; how the server runs them is in `docs/HUE.md` "Automations on the server"; the
drawing is `docs/drawings/hue-w5.html`. Features E1 to E7, D19 and D20.

Lumen runs its own with PUT only, so nothing new is made on the bridge. Those made in the Hue app are listed beside
them and can be switched and deleted, never read further or edited.

## The screen (`/clock`, `ui/automations/AutomationsScreen.tsx`)

The third door of five on a phone, between Scenes and Settings. A computer shows the left column and, beside it, either
what is set or the open form. A phone shows one or the other.

1. **I'm leaving** and **I'm home**: the two buttons that are always there (`docs/SHORTCUTS.md`). A web app cannot
   watch where a phone is, so these stand in for that.
2. **Wake up**, **Go to sleep**, **Every day**.
3. **Lamps off in**: pick a room, then 5, 10, 30 or 60 minutes, or **Other** (the number pad, 1 to 720). One press
   saves the room's timer and starts it. A countdown from **Tell me a mood** is started the same way (**Start**, and it
   takes the room's timer). "One soft blink at the end" is one breath, never a flash. A running one says
   "Living room off at 21:30" with **Stop**; there is no countdown on screen.
4. **Already set**: a row each, with a switch. Press a row to change it; **Play now** or **Stop** and **Delete** are
   inside. Delete asks first. A fault shows under its row in one sentence.
5. **Follow the daylight** (`/settings/sun`, `docs/DAYLIGHT.md`).
6. **Made in the Hue app** (`BridgeList.tsx`).

A room's screen shows the same for that room (`RoomAutomations.tsx`): its rows, its running timer and the three doors.

## The forms (`Editor.tsx`)

Every answer is filled in, so **Save** can be the first press. **Try it** puts the end light on the lamps now, with
Undo.

| Form | Filled in | Asks |
| --- | --- | --- |
| Wake up (`WakeSleep.tsx`) | Bedroom (else the first room), 7:00, school days, 20 minutes | which lamps, time, days, how slowly; More: the end light and "Off after" |
| Go to sleep (`WakeSleep.tsx`) | Bedroom, 20:30, every day, 20 minutes, off | which lamps, time, days, how slowly, off or night light |
| Every day (`Schedule.tsx`) | the first room, 18:00, every day, Evening | which lamps, a time or sunrise or sunset (moved by 15 minutes a press), days, what, how slowly, when to stop |
| Change through the day (`DaySlots.tsx`) | Morning 7:00, Bright day 12:00, Evening 18:00, Sleepy 22:00 | which lamps, 2 to 10 times, each with a light and how slowly |

### Which lamps? (`WhichLamps.tsx`)

- The rooms and zones are keys, and several can be pressed. **Whole home** puts the others out, and the other way round.
  In a new form the room pressed is a guess, so the first key pressed takes its place; one room stays one press. On a
  room's screen it is that room, no guess. A room with only some lamps chosen has a ringed key; pressing it takes the
  room whole.
- **Choose lamps** says what is chosen ("All 6 lamps in Hallway", "3 of 8 lamps, 2 go off") and opens the lamps by room.
  Each is **On** (takes part), **Off** (goes off when it starts; in "Change through the day" at each time) or
  **Leave it** (not touched), and a room has **All on**, **All off** and **Leave all**. Lamps joined as one are one row.
- Saved is the smallest true thing (`chooseLamps`): a room with every lamp On is the room (`groupIds`), so a lamp added
  to it later takes part. A room with exceptions is its lamps (`lightIds` and `offLightIds`); a lamp left alone is in
  neither.
- Rows say "Hallway, 2 lamps off". **Every day** may only switch off ("Off at 18:00"): it then asks for no light. The
  other three need one lamp On. With nothing chosen Save is greyed and one line says why (`whyNoLamps`).
- A scene of the Hue app is offered when all the lamps to light are in its room. With exceptions it is sent lamp by lamp.
- **Lamps off in** keeps one room: a room has one countdown.

Back closes the number pad, then the form (`ui/use-card-step.ts`), and the number pad of **Lamps off in** too; on a
room's screen **Change room** too. In the
number pad one or two digits are the hour (7 is 07:00), three or four are hours and minutes.

"What" is one of the scenes that light those lamps, the light of one of the owner's buttons, a scene made in the Hue app
for that room or zone, or Off (not offered in "Change through the day", which only changes lamps that are on). A scene is saved
as a copy of its settings, because the server does not know the ready-made ones; changing the scene saves the
automations that carry it again (`store.automations.sceneChanged`).

A sun time needs the home's place: without it Save is greyed with "Tell Lumen where you live first, or pick a time."

## Code

| What | Where |
| --- | --- |
| Words, filled-in answers, rows (pure, tested) | `web/src/lib/automations.ts`, `web/test/automations.test.ts` |
| Read, save, run, stop | `web/src/state/automations.ts` |
| The screens | `web/src/ui/automations/`, `web/src/styles/automations.css` |
| In the demo | `web/src/providers/demo.ts`: kept on the device, and nothing runs by itself on a clock |
| Server | `api/src/home_api/routes/automations.py`, `api/src/home_api/automations/`, `hue/behaviours.py` |
| Browser tests | `web/e2e/hue-automations.spec.ts`, `web/e2e/clock-lamps.spec.ts` |

## Not built

- Coming and leaving by the phone's location (E9, E10), mimicking presence (E8) and editing what the Hue app made.
  Why: `docs/HUE.md`.
- Nothing here has run against a real bridge yet: the hardware checklist in `docs/HUE.md` has the steps.
