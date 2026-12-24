# Motion

How Lumen moves, and why. Code comments cite this file as `docs/MOTION.md`.

## The idea: real things move, and light arrives

The interface is made of real parts (docs/LOOK.md): a key goes down, a cap slides in its slot, a plate glides to where
you are. The other thing that moves is light: a lamp that comes on glows up. Nothing else moves.

| Where | What moves | Why |
|---|---|---|
| A key is pressed | It goes down 1 px and its shadow closes, 100 ms | The press was felt |
| A switch is pressed | The porcelain cap stretches under the finger and slides to the other end, 220 ms; the slot fills with the lamp's light | It feels like a real switch |
| A dimmer is dragged | The cap follows the hand; the light in the slot follows the cap | What you hold is what you change |
| A lamp comes on (3D view, lamp panel) | Its own light spreads once from the glass, 0.7 s | You see which lamp answered, in the colour it is now |
| A room's own switch is pressed (sidebar, Rooms, a room on Home) | For about a second its lamps change one after another, 55 ms apart. Any other change (one lamp, a late confirmation) shows at once | A room is many lamps; you see them all arrive |
| A tab, a scene or a part of a tray is chosen | The blue enamel plate glides from the old one to the new one, 380 ms | Where you were, where you are |
| A page opens | Its words and plates come up out of the wall, 200 ms | Calm, never a wait |
| A panel opens | It fades in, 220 ms; on a phone it comes up from below, 300 ms. The home moves out from under it, 380 ms (docs/LOOK.md "The home makes room") | Nothing you need is covered |
| A question or an editor opens | It rises 8 px (24 px from below on a phone) and what lies behind it darkens | It stands in front |
| A photograph is ready | It fades in on its mount, 220 ms, over the one before | Quiet, never a shimmer |
| The sky changes | Every colour, edge and shadow of the interface fades with it, 600 ms | One light for the home and the page |
| The 3D view first draws | The home comes up out of the wall's colour, 0.6 s | The one authored moment |
| A toast appears | It drops in from the bar above | It came from the app, not from nowhere |
| The tour: the walls rise (docs/TOUR.md) | The walls grow from 2 cm while the camera tilts from straight above into the 3/4 view, 2.4 s `easeInOut`; the "Walls up" bar fills with the same progress | The plan becomes your home in front of you |
| The tour: to a room | The camera orbits to the room, 2.0 s `easeInOut` (2.4 s out to the whole home), under a soft blue wash (up to 0.22 by 35 %, gone by 85 %) and, on high quality, up to 3 px of blur. No streaks, sweeps or glints | One calm move, one room |
| The tour: a room fills in | After landing, the room takes its real floor, walls, furniture and light under a blue copy of itself that fades 0.7 → 0 in 0.8 s; the room before goes back to blueprint in the first 0.5 s of the next move | You see which room is "on stage" |
| The tour: text and card | Out 160 ms before a move; in 300 ms, 120 ms after landing, opacity and blur 6 → 0 px (never moved). Numbers count up 900 ms `easeOut`, charts draw in 700 ms, the step mark fills over the step's time | The numbers arrive with the room, nothing shifts |
| Walking, seen from behind (docs/WALK.md "Seen from behind") | You turn, set off and stop like a person; the camera follows you, comes in fast when a wall is behind you and goes out slowly; the figure comes and goes in 0.14 s. The view itself never bobs | You feel where you are in the room, and nothing jumps |
| Room names on Home | While the home turns a name keeps its place beside its room; when it stops it settles into its best place, 220 ms (docs/LOOK.md "Names never cover a lamp") | Names never jump and never cover a lamp |

Only real changes animate, and each plays once:
- A lamp that is already on when the view opens does not bloom (`nextIgnite` in `web/src/lib/motion.ts`).
- A lamp switched on from another page does not bloom later, when you come back to the home
  (`useIgnites(live)`).
- A finished bloom hides for good (`doneOnce`), and the home's entrance plays only the first time
  (`data-drawn`). Without this, CSS replays every animation in the 3D view each time it comes back
  from `display: none`.
- A highlight's first placement, and its first placement after being hidden, does not slide in from
  the corner (`useIndicator` treats a zero-size target as "nowhere").

## Rules

- **Timing.** Press 100 ms (`--t-press`). State 220 ms (`--t-state`). Glides 380 ms (`--t-glide`, `--ease-glide`: quick
  start, long soft landing). Light 0.6 to 0.7 s, because light takes a moment. Exits are quicker than entrances.
- **Entrances never move layout.** Pages, panels, the canvas and toasts animate opacity and clip only, never
  `transform`, so nothing shifts under a finger or a measurement. Only what stands in front of everything (a question,
  the mode editor) rises a little. They use fill-mode `backwards`, so nothing is left on the page when they end.
- **No streaks, sweeps, glints or shimmer.** Porcelain and enamel have a lit edge that stands still.
- **Nothing loops** except the pending ring, which means "waiting for the lamp".
- **Idle costs nothing.** All of it is CSS transitions and one-shot keyframes; the 3D view still draws
  no frames when nothing changes. The engine's own lamp fade (450 ms) is unchanged.
- **Reduced motion.** With *Reduce motion* on, the app-wide rule in `base.css` makes every animation and
  transition instant: highlights jump, blooms and entrances don't play. The tour cuts from step to step
  (one 3D frame each), nothing counts, charts appear drawn, no wash and no blur, and each step holds 6 s. Colour and state still change,
  because they carry meaning. A transition there lasts exactly 0 s: with any longer one on every element, Safari passes a
  new colour down the page one element a frame, and on a slow phone words are left in the last light's ink.

## Files

- `web/src/lib/motion.ts`: pure rules (`nextIgnite`, `boxIn`, `sameBox`), tested in `web/test/motion.test.ts`.
- `web/src/ui/motion.tsx`: `useIgnite`, `useIgnites`, `doneOnce`, `useWave`, `useIndicator`, `<Indicator>`.
- `web/src/styles/motion.css`: every keyframe above; the presses are with their parts in `parts.css`.
- `web/src/lib/make-room.ts`, `web/src/ui/look/make-room.ts`: the home stepping aside.
- The tour: `web/src/lib/tour-shots.ts` (shot times, wall level, fill and wash curves), `web/src/lib/tour-play.ts`
  (the autoplay clock), `web/src/ui/Tour.tsx` and `web/src/styles/tour.css` (docs/TOUR.md "Motion").
