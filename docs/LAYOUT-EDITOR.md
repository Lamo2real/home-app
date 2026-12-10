# Layout editor (Plan)

The owner must have full control over the model of the home: create, read, update and delete every
element, by dragging and by typing exact measurements. Nothing in the model is fixed.

## What can be edited

| Element | Create | Update (drag) | Update (exact fields) | Delete |
|---|---|---|---|---|
| Wall | draw with the Wall tool (click start, click end; keeps chaining until Esc / double-click) | move whole wall, drag either end; ends joined when the drag starts move together (passing over another wall's end does not pick it up) | start x/y, end x/y, length, angle, thickness, height | yes (its openings go with it) |
| Door / window (opening) | Door / Window tool: click on a wall | slide along its wall | offset from wall start, width, sill (window), head height | yes |
| Room | Room tool: drag a rectangle, or click points and close the shape | move whole room, drag corners, add a corner on an edge midpoint handle | name, type (archetype), floor, Hue room link, each corner x/y, area shown read-only | yes (its furniture and lamps are kept and re-assigned to the room they now stand in, else the nearest room) |
| Furniture | pick from the catalogue, then click to place (default size from the catalogue) | move, rotate handle | x, y, elevation, width, depth, height, rotation (degrees) | yes; also duplicate |
| Lamp (fixture) | Lamp tool: pick a kind, click to place | move | x, y, height above floor, kind, Hue light link | yes (a Hue light stays on the bridge; it is just not placed) |

Also: undo and redo (at least 100 steps), snapping (off, 1, 5, 10 cm; default 5 cm; "off" still keeps
whole centimetres; wall ends snap to other wall ends within 15 cm whatever the grid step; a door or
window snaps its near edge, the number its fields show), keyboard (Delete/Backspace, arrows nudge 1 cm, Shift+arrows
10 cm, Cmd/Ctrl+Z, Shift+Cmd/Ctrl+Z, Cmd/Ctrl+D duplicate, Esc ends a tool/clears selection),
"Start from an empty plan" and "Restore the sample home" (both confirm first, both undoable). An empty
plan shows where to start (draw walls or a room).

Hue lights are placed automatically only while the layout is still the starting copy, and after
that only for a light the bridge never reported before (a new bulb). A lamp the owner deleted or
unlinked is never brought back; its light waits in the Lamp tool's "Unplaced Hue lights".

## Units and coordinates

- The stored layout stays in metres (CONTRACT §5): plan x = layout x, plan y = layout z. Heights are
  the layout y.
- Every field in the UI is in **centimetres**, whole numbers, except angles (degrees, one decimal).
  Values round-trip exactly: typing 347 cm stores 3.47 m.
- Dimensions are drawn on the plan: each wall's length, the size of the selected item (a room: each
  edge's length), and while dragging furniture or a lamp, the distance to the nearest wall on each side.
- A typed value that does not fit (a door wider than the wall left of it, a sill above the head) is
  refused with the allowed range; it is never silently changed to something else.

## Where it lives

- A **Plan** tab (route `/plan`) in the sidebar and phone tab bar, between Rooms and Scenes.
- Desktop: plan canvas on the left, inspector on the right; tool bar on top.
- Phone: plan canvas full screen, tool bar at the top, inspector as a bottom sheet. One finger drags
  the selected item or pans empty space; two fingers pinch-zoom and pan.
- The 3D home shows the same layout. Its Arrange mode drags lamps and furniture (floor plane, keeps
  height) and tapping a piece of furniture in Arrange opens it in the Plan.

## Saving

Every edit goes through the store as one operation, is added to the undo history and is saved with
the existing debounced, conflict-merging `PUT /api/layout`. Any edit sets `placeholder: false`.

## Validation

The editor never draws a wall longer than 50 m. The plan shows a warning (not a blocker) for: a room whose outline crosses itself, an opening that
does not fit on its wall, furniture or a lamp outside every room. The API rejects (400) only what
cannot be drawn: non-finite numbers, sizes ≤ 0 or > 50 m, coordinates beyond ±200 m (an opening's offset
along its wall: up to the longest wall two such ends allow, about 566 m), rooms with fewer
than 3 corners, more than 500 walls / 200 rooms / 1000 furniture / 500 fixtures, duplicate ids.
