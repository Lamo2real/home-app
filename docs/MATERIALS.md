# What the rooms are made of

From eye height the rooms look lived in: an oak floor with real boards, plaster walls, tiles, cloth, furniture you
could sit on, lamps with shades, doors, radiators, curtains and a few things left on the tables.
Code comments cite this file as `docs/MATERIALS.md "Section"`.

Three rules hold everywhere:

- **The plan decides.** Every piece keeps the owner's exact place, turn and size, and the colours the owner set.
- **What only dresses a room is nothing you can touch.** It is never picked, measured, saved or walked into, and it
  steps aside for what the owner puts there.
- **The first picture never waits.** Files come in after it, and a file that does not come leaves today's plain look.

| Where | What |
|---|---|
| `web/src/engine/materials/palette.ts` | The one set of materials the whole home shares (`M`) |
| `web/src/engine/materials/library.ts` | The pictures, the queue that brings them in, the sky in shiny things |
| `web/src/engine/materials/uv.ts` | Pictures in real size |
| `web/src/engine/materials/shapes.ts` | Rounded boxes, turned and bent shapes, `Kit` |
| `web/src/engine/materials/files.ts` | The list of files, written by the packer |
| `web/src/engine/furniture/pieces.ts` | Every kind of furniture |
| `web/src/engine/furniture/models.ts`, `pack.ts` | The real models and their file format |
| `web/src/engine/furniture/context.ts` | What stands round a piece |
| `web/src/engine/furniture/wall-plan.ts`, `wall-dressing.ts` | What is on the walls: where, and how it looks |
| `web/src/engine/furniture/mirror.ts`, `web/src/engine/mirrors.ts` | What a mirror shows: a plain picture of the room, and the real reflection |
| `web/src/engine/furniture/lamps.ts` | The eleven light types |
| `web/public/assets/room`, `web/public/assets/furniture` | The files, with `CREDITS.txt` |

## Which surface goes where

| Surface | Where |
|---|---|
| Oak herringbone | A wood floor, so rooms that run into each other share one |
| Oak planks | A wood floor in a bedroom, a children's room, a walk-in closet or on a balcony |
| Limestone tiles, 33 cm | A tile floor, and larger ones on a stone floor |
| Grey stone tiles, 20 cm | A tile floor in a bathroom or a toilet |
| White glazed tiles, 15 cm | A bathroom's walls, and the wall behind a kitchen worktop |
| Wool | A carpet floor, and rugs |
| Painted plaster | Every wall and ceiling |
| Oak and walnut veneer | Tables, desks and wardrobes; bookshelves and dining chairs made by code |
| Linen and a tight weave | Sofas and beds made by code, curtains, cushions |
| Marble | Kitchen worktops, stone shelves |
| Brushed metal, brass, chrome, glaze | Legs, lamps, taps, baths |

The floor kind is the owner's choice (`floor` in the layout); the room's kind only picks how it is laid
(`floorMaterial`). Cloth and wood pictures are grey, so the palette's own colours come out unchanged (`skin`, `tint`).

### Tiles laid one by one

A bathroom's floor is laid over its slab tile by tile (`laidTiles`): each tile is cut from another part of the picture, turned,
and a touch lighter or darker and off level, with a worn edge and a sunk joint, and cut to the room's outline. It is dressing:
never picked or measured, not in the tour, and not made without a graphics card. There the slab's own picture is the floor.

## Real size

A picture says how many metres it covers. `metreUv` works out each shape's texture coordinates from its size in metres,
so a board is as wide on a small table as on a big one, and the grain runs along it. Round shapes have it wound round
them. Walls and tiles are laid by where they stand, so they carry on past a corner of a part (`userData.laid`).

The pictures are not flipped on their way in. The reliefs' up and down is turned in `normalScale` instead (`RELIEF`).

## Loading

1. The home is drawn as it always was, in plain colours. A surface already has its picture's place, one dot of its own
   mean colour, so its shader is built once and a picture coming in changes no program.
2. After the first frame the engine calls `startRooms`. Four files come at a time. A picture goes to the graphics card in
   a quiet moment (`requestIdleCallback`), never in the middle of a flight of the tour (`RoomHost.moving`). A model is made ready in such a moment too.
3. The home is drawn again at most every 350 ms while files come in, and then rests: 0 frames.
4. A furniture model shows only when its shape and all its pictures are here. Its piece is then built again
   (`LayoutView.sync` with the same layout). That waits for the drop while you drag a piece, and for the end of a flight of
   the tour or of Home's opening.

`house.drawing` stays true until everything is in, so tests can wait for it. A file that fails is not asked for again
until the next start. When the engine goes, or the graphics card loses its memory, everything goes back to plain and
comes in again from the browser's own store.

When you leave the page while files are on their way they are let go of, or Safari would write down an error for each. If
the page is still there three seconds later (the link was a download), or comes back, they are asked for again.

Measured on the demo home, built for production, with the live site's security header (a Mac, 8 and 6 visits each,
taking turns with the build before this):

| | Before | Now |
|---|---|---|
| First picture, computer | 245 ms | 251 ms |
| First picture, phone size (WebKit) | 302 ms | 278 ms |
| Room files asked for before the first picture | none | none |
| Draw calls, home view, computer | 578 | 182 |
| Draw calls at eye height, 15 places by day | 56 to 356 | 46 to 135 |
| Picture memory, computer | 16 MB | 131 MB |
| Picture memory, phone size | 16 MB | 66 MB |

The service worker keeps these files when they are first used. They are never in its list of files to fetch at install.

## One shader

A browser builds a shader for every different kind of material, and on a machine that has never seen the home each takes a
tenth of a second or so. So everything solid is of one kind: a material fills the same slots whether it has pictures for
them or not (`whole`: one dot that changes nothing), and a shape has a colour and a place on the picture at every corner
(`complete`). Cloth and leaves have their back as a shape of its own (`bothSides`) in place of a two-sided material.

What is left are shiny things (they show the sky), leaves cut out of their picture, lamp shades, and glass. Home and a walk
through it need 20 shaders in place of 41, and the opening on a new machine is as quick as it was before there were any
pictures.

## Two sizes

A phone (a touch screen under 600 px on its short side) or a device on low quality gets the small set. Each file comes in
two sizes:

| | Files | Download | On the graphics card, all of them at once |
|---|---|---|---|
| Large | 80 pictures | 2.7 MB | 140 MB |
| Small | 80 pictures | 1.0 MB | 61 MB |
| Furniture shapes | 20 | 1.3 MB | the same in both |

How many dots each may have is in `most` (`scripts/pack-room-assets.mjs`): a floor 1280 across, other colours 768 or 1024,
a relief 512, gloss 256; about half of that on a phone.

`web/test/room-assets.test.ts` fails when the small set passes 120 MB. A phone keeps one copy, the graphics card's. The
made sky is stored in half-size numbers, because iPhones cannot smooth pictures of 32-bit ones.

## Graphics memory

The files stay WebP. On their way in, a worker (`engine/pictures/`) turns each into the graphics card's own small format, so
it takes a quarter or an eighth of the memory and is drawn quicker. The street's and the house's colours go the same way.

| | Computer | Phone | Memory, against a plain picture |
|---|---|---|---|
| Colours | BC1 | ETC1 (every ETC2 card reads it) | an eighth |
| Reliefs, and gloss with nothing in its third number | BC5 | two plain numbers | a quarter, half |

The third number of a relief follows from the other two (`reliefZ`). As they are stay: a picture that is see-through (leaves), a
relief smoothed so far that its third number says something of its own, gloss with three numbers, and everything where the
browser has no such format or no graphics card. The smaller copies are mixed as light, as the card mixes them. On the demo
home's fixed pictures no dot is more than 12 steps of 255 off, and the middle one less than one.

**Without a graphics card** (a remote desktop, a test machine) the processor works out every dot, and the full look takes
two and a half times as long to draw. There nothing comes in: the plain colours and the code-built furniture stay
(`roomsFit`), and the materials look no picture up, not even one dot (`dressFor`): that alone saves a fifth of the time.
The browser tests on GitHub run that way. To see the full look in one, start Chromium with
`--use-angle=metal --enable-gpu --ignore-gpu-blocklist` on a Mac.

## The sky in shiny things

Steel, chrome, brass and glaze need something to show. Until the home has surroundings of its own they show a soft
made-up room (`makeSky`): light from above and from two windows. It is gentle: 0.3 by day, 0.15 at night.

When the scene has surroundings of its own (`scene.environment`) before the first frame is drawn, shiny things show those
and the made room is never built (`RoomHost.lit`).

## Glaze

In a room, what is smooth shows that room (`ltMirrored`, `light/shaders.ts`): the ceiling lighter, the floor darker, the corners
soft, and the windows where they are. It is sums on the room's own box, no picture and no drawing. The rougher a thing is the
softer it gets; past a roughness of 0.62 it is one even light. Baths, basins and tiles are glazed: they show more of it than paint.
A bath's enamel (`M.enamel`, `LT_ENAMEL`) is the smoothest: the tiles of the walls and the floor and the window are plain in it.

## Mirrors

While you walk, the mirror before you shows the real room and you (`engine/mirrors.ts`): the home is drawn once more from
behind the glass, just before the picture. It costs as little as it can:

- only the nearest mirror, only when you stand in its room or its doorway, on its front side and within 6 m;
- only the piece of the picture the glass covers, at 0.6 of its fineness while you move, 1024 dots each way at most, 384 on a phone;
- the street and the building only when a window of the room is in the mirror: that is half of what there is to draw;
- what only throws a shadow, and the sky, are never drawn into it;
- on a phone a bathroom's mirror has only what is in that room and on the walls round it (its door is shut while you walk), and
  not the walls behind its tiles;
- only when the picture itself is drawn: at rest there are no frames;
- with the same shaders as the picture, so none is built for it. The moving view's reflection is a finished picture, like the
  canvas; the still view's is plain light, one for each of its pictures, so it gets the same soft shadows and clean edges.

A wall that is open for the camera behind you stands in the mirror as it is, and so do you when you look through your own eyes (once
you have been seen from behind: before that your figure has not been fetched).

Everywhere else (the home from above, the photographs of rooms) and always without a graphics card, a mirror shows the room as
plain boxes, each in its own colour (`sceneOf`), in the light of the wall it hangs on. The processor works that small picture
out (112 by 128 dots), and only when your eye has moved and is within 5 m. A mirror on the plan, whose room is not looked up,
shows an ordinary room, and shows the real one while you walk.

## Screens

A TV or a computer screen that is off is black glass in a thin frame (`screenGlass`, furniture/mirror.ts). While you walk within
8 m of a TV the same way of drawing as a mirror's shows the real room in it, fainter than dark glass gives it back, soft, and going out toward its edges: under 3 % straight on,
more from the side, and for only a quarter of the still view's pictures. The street behind the windows is left out of it, and so are you: it hangs at chest height and would show a body without a head. On a phone, and in a computer screen, it shows the room's walls,
ceiling and windows instead, as glaze does, with nothing drawn twice. Lamps are never hot dots in it. Without a graphics card it is
the plain dark box it was.

A light strip behind a TV (within 16 cm of its back) shines on the wall all round it, in the strip's colour (`light/backlight.ts`).
The wall's own paint works that out, for two TVs at most: no light and no draw more.

## Thresholds

Where two rooms with different floors meet lies one flat oak strip, 7 cm wide and 9 mm high (`engine/thresholds.ts`), in the
doorway and on under the wall, so no tile ends in a bare edge, also where a wall has opened for the camera. Two that meet at a corner are cut slantwise, one that runs into another's side stops at it (`endOf`). All of a home's strips are
one draw. Tiles are laid from their room's own corner, so their first joint lies on it. They come with the slab: the tour never
shows them in blueprint.

## Made by code

`Kit` puts a piece together from rounded boxes, posts, pipes and turned shapes, and draws each of its materials once.
Everything without a picture (paint, books, handles, taps, glaze, lamp stems) is one mesh, whatever it is made of
(`plain`): the colour is on its corners, and how rough and how metal it is comes from its place on a picture of 32 dots
(`kindAt`). A cupboard with its handles and its dark foot is one draw call. That mesh is made of `M.trim`, or of `M.gloss`
when a part of it shines.

`Kit.detail` holds legs, doors and handles. They are meshes of their own, so the tour's outlines can leave them out; a
piece the tour shows as one box has them in with the rest.

## Furniture

`drawPiece` takes the real model when it is here and fits, else the code-built piece.

- **Fit.** A model is stretched to the owner's exact width, depth and height. When one of the three would differ from the
  footprint's mean by more than 25 %, the code-built piece stays. When two models fit, the one stretched least is taken.
- **Its colours** are its own. Pieces have no colour in the layout.
- **In the tour** a piece made of many parts shows as one box (`userData.bpBoxed`), a table or a chair as its top or its
  seat.

| Kind | Real model | Made by code |
|---|---|---|
| Sofa, armchair, coffee table, TV console, chair, nightstand, plant, fridge, bed, basin, toilet, washing machine | yes, where it fits | at other sizes, and until the model is here |
| Bathtub, rug, dining table, desk, desk chair, TV, bookshelf, counter, kitchen island, bench, wardrobe, cabinet, mirror, shelf, shower | | always |
| Any other kind | | a plain box |

A bathtub is one skin of enamel at the owner's exact size (`bathtub`): a foot set back, a rim, a steep inside, a tap, an overflow
and a drain. It is darker at its foot and down inside.

A sofa's back has seams its model has not (`seams`), in the model's own cloth and felt from its shape: one draw more. The throw over it (`throwOver`)
lies askew, falls straight from where the back stands out furthest, and ends in folds, two stripes and a fringe.

The bed's model is as smooth as if it had been ironed, so its cover and its blanket get soft folds when it is dressed (`slept`). The
fridge's model has no handles: `fridgeHandles` adds them. The kitchen's sink is a real bowl in a hole sawn in the worktop
(`sawnTop`). A desk has a mat, a keyboard with keys, a mouse, a notebook and pens; the screen's cable goes down through the desk,
never behind it, where the window's board is.

Bookshelves are full of books, a few with titles, with boxes on the lowest shelf. The same piece looks the same every time:
its id seeds the choice. One bookshelf holds at most 1,500 books, so a shelf typed in as big as a house does not stop the
page.

`furnitureParts` (`lib/catalog.ts`) says what you walk into. `web/test/engine-rooms.test.ts` and `furniture-parts.test.ts`
hold every drawing against it.

## What stands round a piece

`aroundOf` works out, from the plan alone, what a piece's drawing depends on. A piece is built again only when that
changes.

- **A table** draws chairs of its own only when no chair or bench of the plan is within 75 cm of it.
- **A chair at a desk** is a desk chair.
- **Kitchen counters** share one sink (under a window when there is one), one hob with an oven and a hood, cupboards on
  the wall between the windows, and nothing in front of a window. A counter may stand a little way into its wall:
  what is on it starts at the wall's face, not at the counter's back. The chopping board leans on the wall, and lies flat
  in front of a window, so it never goes through the window board.
- **A TV in front of a window** stands on a foot, down to the console or the floor. On a wall it hangs.
- **Where a lamp stands** nothing else is put.

## On the walls

`dressingPlan` says what is on each wall, in metres along it. It is pure and works on any plan.

| What | Where |
|---|---|
| Skirting | Every wall but tiled ones; it stops at door frames |
| Door frame and lining, an oak strip on the floor | Every doorway |
| A door standing open | A doorway up to 1.05 m wide, flat against the wall beside it, where there is room. The front door is shut (`buildShutDoors`) |
| Window frame, board and frame round it | Every window |
| Radiator | Under a window in an outside wall, not in a bathroom, when nothing stands in front of it |
| Curtains on a rod | Living room, dining room, bedrooms, office. Two windows side by side share one rod, held once more between them. They hang from rings in narrow pleats on a sewn tape, and fall open into folds. They end on a desk's top and give way to a wardrobe |
| Switch and socket | Beside each door, and low on a long wall |
| Tiles | Bathroom walls, and from a worktop to the cupboards. Each is a tile of its own with a 3 mm joint of grey grout round it, a small edge that turns down to that, a slightly domed glaze, and a white and a slant its own (`tileFaces`). The window shows in the glaze with its sashes and the dark houses low in its panes, broken from tile to tile (`ltMirrored` in `light/shaders.ts`). Right over the floor, near the bath, a shelf, a towel or a mirror they grow darker (`shaded`). Without a graphics card they are one flat picture |
| Mirror and towels | Over the basin (unless the plan has a mirror), and on a free wall. A towel is cloth folded over its rail (`towel`): thick, nearly flat, with a straight hem and its woven band |
| A shelf with bottles, rolled towels and a towel under it | A free stretch of a bathroom's wall |
| Coats and a cloth bag | In a hallway, over the bench or near the front door. Empty sleeves lie on the coat's own front (`coat`) |
| Pictures | One wall of each living room, bedroom, office and hallway; smaller ones on up to two more stretches of a living or dining room of 22 m² or more |

Everything hangs in its wall's own group, so it sinks with the wall in the dollhouse view and rises with it in the tour. It
is marked `userData.dressing`: no shadow, no pointing at it, no size, and it shows in the real look only.

## Lamps

All eleven types have their real parts: opal glass in a brass ring, a rose and a cord, a can on its bracket, a rail with
heads, curved arms with small bulbs, a turned ceramic foot, an aluminium channel.

A shade is cloth or opal glass in exactly the owner's colour. It is solid: neither the bulb nor its own far side shows
through it. Lit, it is the brightest thing in the room but for the bulb (`SHADE_LIT`, engine/index.ts) and glows through its
weave in the lamp's own colour and strength: most where you look straight at the bulb behind it, less and deeper in colour towards
its sides and both hems (`glowing`). The bulb itself glows
too, so you see it from under a shade. No lamp's drawing changes where its light comes from (`sourceOffset`).

A cord reaches the ceiling, so a hanging lamp is built again when the walls get higher.

A lamp that is off has matt glass: a window shining in it looked as if the lamp were on (`dullWhenOff`, `engine/index.ts`).

## The furniture files

A furniture file is gzip over plain numbers (`readPiece`): places and texture coordinates in 16 bits, directions and
colours in 8, each as the step from the one before. It is not glTF. The packed kind of that needs WebAssembly, which
the live site's security header does not allow, and the plain kind is five times the size. Pictures are WebP beside it.

## Making the files again

```
cd web
node scripts/pack-room-assets.mjs --materials DIR --models DIR --models-phone DIR
```

It needs `cwebp` (Homebrew: `webp`) to make pictures smaller.

The three folders hold the prepared CC0 files (textures with a `manifest.json`, `.glb` models with large and with small
pictures). It writes both asset folders and `files.ts`. Every name carries its content's hash, because the live site
keeps `/assets/` for a year. It keeps `CREDITS.txt`.

## Credits

All files are CC0. Textures are from Poly Haven and ambientCG. Models are from Poly Haven, or made for Lumen by code. The
makers are named in `web/public/assets/room/CREDITS.txt` and `web/public/assets/furniture/CREDITS.txt`.
