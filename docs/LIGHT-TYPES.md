# Light types

The owner can place, edit and delete every kind of light found in a home. The same applies to lamp shades.
Measurements are exact: positions, heights, lengths and shade sizes are typed in centimetres, like
everything else in the Plan (docs/LAYOUT-EDITOR.md).

## The types

| Owner's word | `kind` | Mounted | What it looks like in 3D | How it lights |
|---|---|---|---|---|
| Ceiling light | `ceiling` | flush on the ceiling | a disc | broad pool below |
| Pendant light | `pendant` | hangs on a cord from the ceiling, drop set by height | shade + bulb on a cord | pool below, warm glow through the shade |
| Wall light | `wall` | on a wall face, facing into the room | a small sconce on a back plate | wash up and down the wall, small pool |
| Chandelier | `chandelier` | hangs from the ceiling | a centre stem with `arms` arms, a bulb (or small shade) on each | wide, bright, many sparkle points |
| Floor lamp | `floor_lamp` | stands on the floor | base, pole, shade | pool around it, glow through the shade |
| Table lamp | `table_lamp` | stands on furniture (height = table top; docs/LAYOUT-EDITOR.md "On the table"), else on the floor | base, body, shade | small pool on the table and floor |
| Spotlight | `spot` | surface-mounted on the ceiling or a wall, can be aimed | a short can on a swivel | a narrow cone in the aimed direction |
| Track lighting | `track` | a rail on the ceiling, `length` long, with `heads` heads | rail plus small aimed heads along it | one narrow cone per head, all aimed the same way |
| Recessed spotlight / downlight | `recessed` | flush inside the ceiling | a thin trim ring with a dark lens | a tight cone straight down |
| LED strip | `strip` | along a line, `length` long, at any height (under cabinets, cove, behind TV, along the floor) | a thin bright line | a soft line of light, no pool |
| Bulb (anything else) | `bulb` | where placed | a bare bulb | small all-round glow |

"Lamp shade" is not a separate light. A shade belongs to a light that can carry one: pendant, wall light,
chandelier, floor lamp and table lamp. The owner can add a shade, change its style, colour and size, and
remove it again.

## Fields (CONTRACT v1.5, all optional; absent means the default)

A `Fixture` keeps `id`, `kind`, `roomId`, `position` and `hueLightId` and gains:

| Field | Applies to | Unit / range | Default |
|---|---|---|---|
| `rotation` | `wall`, `spot`, `track`, `strip` | degrees about the vertical axis, plan view, −360..360. For `wall`, the direction the light faces into the room | 0 |
| `tilt` | `spot`, `track` | degrees down from horizontal, 0..90 (90 = straight down) | 90 |
| `length` | `track` 0.3..8 m, `strip` 0.1..20 m | metres | track 1.5, strip 1.0 |
| `arms` | `chandelier` | 3..16 | 6 |
| `heads` | `track` | 1..8 | 3 |
| `shade` | `pendant`, `wall`, `chandelier`, `floor_lamp`, `table_lamp` | `{ style, color, diameter, height }`, or `null` for "no shade" | each kind's built-in default shade |

`shade.style` is one of `drum`, `cone`, `empire`, `dome`, `globe`, `bell`, `cylinder`.
`shade.color` is `#rrggbb`. `shade.diameter` 0.05..1.5 m and `shade.height` 0.03..1.0 m.

The API refuses a field on a kind it does not apply to (422 `invalid_layout`, saying which field and
kind), and refuses values out of range. When the owner changes a light's kind in the Plan, fields the new
kind does not use are dropped. Fields it does use but that were absent get their defaults. A shade is kept
when both kinds carry one.

`position` is the mount point: the ceiling point for ceiling-hung kinds, the point on the wall face for
`wall`, the floor or table-top point for standing lamps, the start of the line for `strip` and the centre
of the rail for `track`.

`rotation` turns a lamp the way it turns furniture. A strip and a track rail run along `(cos θ, −sin θ)`
on the plan (rotation 0 runs along +x). A wall light faces, and a spot and a track's heads aim, along
`(sin θ, cos θ)` (rotation 0 faces down the plan, like a piece of furniture's front), so a track's heads
aim across its rail. The Plan (`ui/plan/lamps.tsx`) and the 3D view (`engine/build.ts`) share this rule.

## In the Plan

- **Lamp tool:** a picker with all 11 types, grouped as Ceiling (ceiling light, pendant, chandelier,
  recessed, spotlight, track), Wall (wall light), Standing (floor lamp, table lamp), Accent (LED strip,
  bulb). Each has its own small icon. Click to place. A wall light snaps to the nearest wall face and turns
  to face into the room: on an outside wall that is always the inside face, whichever side of the wall's
  middle the tap landed; on a wall between two rooms, the face on the side that was tapped. A strip or track is placed by click-drag from start to end, which sets
  `rotation` and `length`; a plain click places the default length. Once placed, dragging either end of a selected
  strip or track changes its length and turn while the other end stays, and both ends snap to corners and walls
  (docs/LAYOUT-EDITOR.md "Line lamps").
- **Plan symbols are drawn to scale:** a strip and a track are lines of their real length, a wall light
  is a half-disc against its wall, and a chandelier shows its arms. Shade diameter shows as the circle
  around a lamp that has one.
- **What is it?** (after a lamp is scanned, docs/HUE.md "Scan a lamp"): the same icons, big: Ceiling, Hanging
  (pendant), Wall, Floor, Table, Strip, and the rest under More.
- **Inspector**, for the selected light:
  - its type (changeable)
  - x and y in cm, and height above the floor in cm
  - rotation, tilt, length, arms and heads, where they apply
  - a **Shade** section: Add shade, then style, colour, diameter and height, or Remove shade
  - the Hue light link
  - Delete
- Every change goes through `editLayout`, so undo and redo, saving and the three-way merge work as for
  every other edit. The 3D view follows live.

## Hue

When an unplaced Hue light is placed, the starting kind comes from its Hue archetype where one matches:
- `pendant_*` → `pendant`
- `ceiling_*` → `ceiling`
- `recessed_*` → `recessed`
- `wall_*` → `wall`
- `*lightstrip*` / `*strip*` → `strip`
- `floor_*` → `floor_lamp`
- `table_*` → `table_lamp`
- `*spot*` → `spot`
- `chandelier` → `chandelier`
- otherwise `bulb`

The owner can change it afterwards.

## Rendering

- Each kind gets its own model and light, built in `web/src/engine/build.ts`.
- The engine still renders only on demand.
- Point and spot lights stay within the existing budget. A track or a chandelier uses one real light plus
  emissive heads or bulbs, not one light per head.
- Shades glow with the lamp's colour when it is on (translucent, warm).
