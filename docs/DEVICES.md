# Switches, sensors and devices

Data: CONTRACT.md "v1.29 Devices" and `store.devices` (`web/src/state/devices.ts`). Screens: `web/src/ui/devices/`.
Drawing: `docs/drawings/hue-w6.html`. The demo has made-up switches, sensors and a bridge.

## The screen

Settings, **Switches and sensors** (`/settings/devices`): keys **All, Switches, Sensors, Lamps**, then one row each:
its sign, name, what it is and its room, "Battery is fine / low / very low", "Not answering", and news of its software.
Switches and sensors come first; a plug is with the lamps; the bridge shows under All only. A sensor row has its switch,
with the word On or Off.

## The sheet of one

Press a row. **Name** (32 at most). A sensor: on or off, and **How easily it notices?** **A little / Normal / A lot**
(0, half of the most, the most), and a line saying that which lamps it switches, and when, is set in the Hue app. A switch: how many buttons, which are set up in the Hue app. **About it**: what Hue
says it is. **Remove** asks first. The bridge has no Name and no Remove. What a device does not send is not shown, and
whether a sensor sees movement is never read or shown.

## Software

"Up to date.", "New software is ready." with **Update** (asks first), "Updating now. Keep it switched on." or "New
software is on its way." While something is updating, the screen looks again every 8 s, 40 times at most.

## Adding one

**Add a switch or sensor** is Find new lamps with `for="accessory"` (`ui/settings/FindLamps.tsx`): the same wait, then
each switch or sensor that turned up, with **Name it**. There is no code to type and no room to pick.

## In a room

`ui/devices/RoomSwitches.tsx` lists the switches and sensors of one room on the room's screen, with the same rows and
sheet, and a key to the whole screen. A group of lamps is not a room of the bridge's, so it lists none.
