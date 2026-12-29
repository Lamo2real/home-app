# The place pack

What the real building and the street around a home look like, so the 3D home can stand in its real place. It is
**private data, never code**: this repo is public, and a pack says where somebody lives. Each home's owner adds their
own, the app gets it at run time behind sign-in, and without one everything looks as before.
Code comments cite this file as `docs/PLACE.md`. The HTTP API and data are CONTRACT.md v1.22.

A pack is one JSON and its pictures:

```json
{ "v": 1, "house": { }, "street": { }, "files": ["above.jpg", "wall.webp"] }
```

`house` is what the building draws from, `street` what the surroundings draw from; one of the two is enough. Here they
are opaque: their size, depth, texts and numbers are checked, and the code that draws them checks what they mean. A spec
points at a picture by its name in `files`.

A home with no street in its pack can ask the map instead. That yes is saved with the home, so it counts on every
device (docs/STREET.md "From the map", CONTRACT v1.32); this file is not needed for it.

## The place file

What the owner adds: one **.zip**, or on a computer a **folder**, with either

- `place.json` (the JSON above) and the pictures it names, or
- `house.json`, `street.json` or both, and pictures: then every picture in it belongs to the pack.

The browser reads it (`lib/place-file.ts`) and trusts none of it:

- A name never becomes a path. One that leads out of the file (`..`, a leading `/`, a drive letter, `\`) or has control
  characters in it refuses the whole file. The one folder everything sits in is taken off; `__MACOSX` and hidden files
  are ignored.
- At most 1000 files, listed in at most 1 MB. A file is unpacked a little at a time and stopped the moment more comes
  out than it said, so a small .zip can't fill the memory. Its checksum must be right.
- Passwords, big-file (ZIP64) and split archives, and any way of packing but the two normal ones are refused.
- Only `.json`, `.jpg`, `.jpeg` and `.webp` are read. Anything else is left out, and the card says which.

`street.json` may list what is on each ground floor (shops, doors, garages, their signs; docs/STREET.md "Shop fronts
and signs") and `house.json` may give signs and code panels of its own (docs/BUILDING.md "Shops"). The pack is private,
so it is the one place where real shop names may stand. Even there, signs are for businesses and plain notices: never a
resident's name, a door code or a phone number. There is no field for a code.

## Pictures

Kept as they are, not drawn again, so a picture keeps its sharpness and its colours. Before sending, the browser takes
out what a camera adds (EXIF with the spot and the time, XMP, notes, a second picture or a film after the end); only the
colour profile stays. Two kinds are drawn again as a JPEG: a photo that only its EXIF says is turned (a phone held
upright), or it would lie on its side once the EXIF is gone; and one whose colour profile is so big (about 64 KB, mostly
print profiles) that the API would not find the picture's size behind it. Its colours are then turned into sRGB, so it
looks right without the profile. The API looks again, at the first 64 KB: the kind its name says, the size, none of that left in
front of the image, not moving. Names are 1 to 80 letters, numbers, `.`, `-` and `_`, start
with a letter or number, and differ in more than capitals.

## Limits

`PLACE_LIMITS` in `shared/contract.ts` and `PLACE_…` in `importer/limits.py` say the same (a test compares them).

| | At most |
|---|---|
| A pack | 40 MB |
| Its JSON | 8 MB, 1,000,000 values, 24 groups deep, texts of 2000 and field names of 100 characters, numbers up to 2⁵³ |
| Pictures | 60, each 10 MB, 8192 px on a side and 16.8 million pixels |
| New packs | 20 a day per home |

`__proto__`, `constructor` and `prototype` are never field names.

## In Settings

Settings → My building, the last card, **Your real house and street** (`ui/settings/PlaceFile.tsx`):

- **Add my place file** and, with a mouse, **Pick a folder**. Then "Looking at your file…", "Sending 4 of 12. Keep this
  page open." with a bar that counts bytes and **Stop**, and "Checking it…", which can't be stopped. The bar never slides
  by itself (docs/MOTION.md: nothing loops). Leaving the page stops the sending. Until the last step the pack from
  before stays.
- With a pack: "Lumen has your house, your street and 12 pictures (31 MB). Added on 23 December 2026.", **Add a new
  place file** (it takes the old one's place) and **Remove…**, which asks first and stays open with the reason if it did
  not work.
- What is wrong with a file is said in one plain sentence that names it. Success plays Screen Tap, an error Double Buzz.
- A pack that is in may still not be on Home. The card then says what is left to do, on every visit: set where the home
  is (Sun and weather), save the building, or, when its house or street **doesn't fit** the saved building (and so is
  left out), find the building again and pick the right one. The map can draw one house as two buildings, and only one
  of them fits. A house is also left out when the home's pin is some metres (20 for a house the map draws in parts, 40
  otherwise) from where it was when the pack was made, so the card names the pin too: type the home's address again.
- The demo says what the card is for. For somebody who shares another person's home there is no card, not even for the
  moment before the API has said so.
- With a keyboard, focus stays in the card while its buttons are away, and comes back to the first one.

## On the device

`lib/place.ts`, used by the store:

- `store.place` (`house`, `street`, `files`) and `store.placeStatus` (`off`, `loading`, `ready`, `failed`). Asked for
  once the home shows, and again when the card opens. The home never waits for it.
- `store.placePicture(name)`: a `blob:` link, or null. Fetched when it is first needed, then from this device. The link
  works until `store.place` changes.
- **The copy.** IndexedDB `lumen-place` keeps the JSON, the pictures used so far and whose it is. The next start shows
  it at once and asks only whether its `id` is still the home's; when the API can't be reached it goes on being used.
- **Forgotten** on Sign out, when a session ends or an account is turned off, on Remove, when the API says there is no
  pack or that it is not this person's, and when somebody else signs in. A browser closed halfway through signing out
  clears it at its next start, before anything shows.
- The service worker never sees it, the browser's own cache keeps none of it (`no-store`), and it is not in
  `localStorage`.

## HTTP API

`routes/place.py`, `importer/place.py`. Adding a pack:

1. `POST /api/place/uploads` with each file's size gives an `id` and one presigned PUT per file. A link takes one file
   of exactly that size and kind, for 30 minutes.
2. The browser sends the files straight to S3, to a waiting place.
3. `PUT /api/place` with the `id` checks everything, copies it to a new folder, writes the record, and only then deletes
   the pack that was there. If another device changed the pack meanwhile the record is not written (`place_busy`) and
   the copy goes. The same `id` again gives the same answer, so a lost answer is no failed upload.

Whether a file arrived is read from the bucket's list, not from asking for the file: the API's role may list by folder
only, so S3 answers 403 for a missing file, the same as for one it may not read. A 403 with every file there stays an
error.

`GET /api/place` signs new 15-minute links each time. `DELETE /api/place` empties the record first, so a save that is
running fails, then deletes every file, kept or half sent; if one stays it says so and asking again gets the rest.

## Storage

In the private import bucket and the one DynamoDB table, like window views (docs/WINDOW-VIEWS.md "Storage").

| What | Where |
|---|---|
| A pack's files | `place/<packId>/<fileId>.<json, jpg or webp>`; they never expire |
| A pack being sent | `gone/.place/<uploadId>/<fileId>…` (the bucket deletes `gone/` after a day) |
| The record | `PLACE`: `{ id, from, savedAt, data, pictures }` and `rev` |
| An upload | `PLACEUP#<uploadId>`: what was promised (1 day). `PLACEDAY#<day>`: how many today |

Every id is random; a picture's own name is only in the record. A person's files sit under `.u/<sub>/` inside the same
top folders and their items in their own `HOME#<sub>` (docs/PEOPLE.md "Isolation"). Logs carry ids and counts only.
Deleting a person deletes all of it. The table's backups keep a deleted record (names and sizes, no content) for up to
35 days; the bucket keeps no old versions, so a deleted file is gone.

## Who can read it

| Who | What they get |
|---|---|
| The home's owner, signed in | their own pack, by links that last 15 minutes |
| `household` (they share the first home) | 403 `not_owner` on all four routes, reading too; no card, no copy. The app knows it from `/api/me` and doesn't ask |
| Everybody else with an account | their own pack only: whose home it is comes from the signed token, never from the request |
| Turned off or deleted | 401 on every request from then on; at the first one, within seconds in an open app, the app signs out and clears the device's copy |
| Nobody signed in, or a phone paired for photos | nothing: the four routes need a sign-in, and `/snap` has no place route |
| Somebody who gets hold of a link | that one file, until the link ends |
| The other Lambdas, the site and CI | none of the files: only the API's role has `place/` (`infra/api.tf`), and the deploy role may read no object but the site's and its own state. The import and daylight workers share the table, so they could read the record: names and sizes, no content |
| Whoever has the AWS account | everything, as with all of Lumen's data |

## Decisions

- **Household can't read it.** The pack is the owner's to share, and it is easier to open up later than to take back.
- **One pack, changed as a whole**, under a new `id` each time: no half-new place, and a device knows with one small
  request whether its copy is still good.
- **IndexedDB, not the service worker's caches**: those are emptied with every new version of the app.
- **No library for the .zip**: browsers can unpack by themselves (`DecompressionStream`), so there is no new code to
  trust and no WebAssembly.
- **The JSON is kept in S3, not in the table**: street data can be megabytes, an item 400 KB.

## Files

- `web/src/lib/place-file.ts` (reading a .zip or folder), `web/src/lib/place.ts` (`PlaceKeeper`: loading, sending, the
  device's copy), `web/src/state/store.ts` (`place`, `placeStatus` and five methods), `web/src/main.tsx` (Sign out
  clears the copy first), `web/src/ui/settings/PlaceFile.tsx`.
- `api/src/home_api/routes/place.py`, `api/src/home_api/importer/place.py`, `webp.py`, `jpeg.py`, `photos.py`, `limits.py`
  and the store's `PLACE…` items; `api/src/home_api/people.py` (deleting a person).
- `infra/locals.tf` (the four routes), `infra/api.tf` (`PlaceFiles`, `PlaceList`), `infra/import.tf`.
- Tests: `web/test/place-file.test.ts`, `web/test/place.test.ts`, `web/e2e/place.spec.ts` (all network stubbed, made-up
  places, under the live site's security header), `api/tests/test_place.py`, `api/tests/test_people.py`,
  `infra/tests/main.tftest.hcl`.
