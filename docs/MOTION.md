# Motion

How Lumen moves, and why. Code comments cite this file as `docs/MOTION.md`.

## The idea: light arrives

Lumen is a home you light. Motion carries that one idea and nothing else.

| Where | What moves | Why |
|---|---|---|
| A lamp comes on (3D view hotspot) | One bloom in the lamp's own colour grows out of its dot, with a thin ring, 0.9 s | You see which lamp answered, in the colour it is now |
| A lamp comes on (lamp sheet) | The orb blooms behind itself, 0.9 s | Same, where your finger is |
| A room's own switch is pressed (sidebar, Rooms page) | For about a second, its dots and lamp orbs change one after another, 55 ms apart. Any other change (one lamp, a late confirmation) shows at once | A room is many lamps; you see them all arrive |
| A room is on (Rooms page) | The card glows softly in its lamps' colour | The page tells the truth at a glance |
| A scene is chosen (scene bar, computer) | The highlight glides to the scene and takes on its colour; its swatch glows | One tap, one obvious answer |
| A tab is chosen (sidebar, phone tab bar) | The highlight, a 1 px accent outline with a faint fill (docs/TOUR.md), glides from the old tab to the new one | Where you were, where you are |
| A scene is chosen (Scenes page) | Four bracket corners in the scene's own colour fade in and settle from 8 px to 4 px outside the card, 320 ms (`.bracket`, docs/TOUR.md "The card") | The chosen one is marked like a drawing, not lit up |
| A switch is pressed | The knob stretches under the finger | It feels like a real switch |
| A round button is pressed | It sinks to 96 % | The tap was felt |
| A page opens | It fades up out of a soft focus; its cards follow, up to 200 ms | Calm, never a wait |
| The 3D view first draws | The home rises out of the dark, 1.1 s | The one authored moment: "Your home, lit" |
| A toast appears | It drops in from the bar above | It came from the app, not from nowhere |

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

- **Timing.** Press 110 ms. State 200–300 ms. Highlights 380 ms (`--ease-glide`, quick start, long soft
  landing). Blooms 0.9 s, because light takes a moment to fill a room. Exits are quicker than entrances.
- **Entrances never move layout.** Pages, cards, the canvas and toasts animate opacity, blur and clip
  only, never `transform`, so nothing shifts under a finger or a measurement. They use fill-mode
  `backwards`, so no filter is left on the page when they end (a leftover filter would trap fixed
  children such as dialogs).
- **Nothing loops** except the pending ring, which means "waiting for the lamp".
- **Idle costs nothing.** All of it is CSS transitions and one-shot keyframes; the 3D view still draws
  no frames when nothing changes. The engine's own lamp fade (450 ms) is unchanged.
- **Reduced motion.** With *Reduce motion* on, the app-wide rule in `app.css` makes every animation and
  transition instant: highlights jump, blooms and entrances don't play. Colour and state still change,
  because they carry meaning.

## Files

- `web/src/lib/motion.ts`: pure rules (`nextIgnite`, `boxIn`, `sameBox`), tested in `web/test/motion.test.ts`.
- `web/src/ui/motion.tsx`: `useIgnite`, `useIgnites`, `doneOnce`, `useWave`, `useIndicator`, `<Indicator>`.
- `web/src/styles/app.css`, section "motion": every keyframe and transition above.
- `web/src/styles/app.css`, section "blueprint look": the bracket corners and the type roles (docs/TOUR.md).
