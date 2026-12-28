# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

Delegated by the owner ("build it out of best practices"). Chosen:

- Web app: Vite + TypeScript + React 19, three.js engine as a framework-free module (`web/src/engine`), installable PWA.
- Backend (owner's choice, 2026-12-10): Python 3.13 on AWS Lambda (arm64) behind API Gateway HTTP API, DynamoDB, Secrets Manager, Cognito, in eu-north-1. CloudFront + private S3 for the app, `/api/*` routed through the same distribution.
- Infra as code (owner's choice): Terraform, state in S3. CI: GitHub Actions, deploy through a GitHub OIDC role.
- Lights: Philips Hue Remote API (CLIP v2 over `api.meethue.com`), confirmed by the owner.

## Users

The owner and their household, controlling the Philips Hue lights in their own apartment. Mostly from an iPhone (17) around the home, and from MacBook Pro 14"/16" and a 32" monitor at a desk.

## Product Purpose

The apartment itself, as a live 3D model, is the interface. You tap a lamp in the model and the real lamp changes. One tap on a scene changes a room or the whole home. Success: every Hue light in the apartment can be controlled from the app, from anywhere, faster than the Hue app, and the model always tells the truth about what the lights are doing.

## Positioning

Not a list of switches. The home is drawn where the lights really are, the light in the model is the light in the room, and nothing is shown as changed until the bulb itself confirms it.

## Operating Context

- Quick, one-handed use on the phone (walk in, tap a scene). Longer arranging sessions on the desktop (placing lamps in the model, tuning scenes).
- Works away from home through the Hue cloud. Hue bridge stays on the home network.
- Based on Meng To's "Andon" (video aSYzO2FGMpU): contract-first, demo data so the engine runs alone, render nothing when idle, tests on every pull request.

## Capabilities and Constraints

- Lights: on/off, brightness, colour temperature, colour (where the bulb supports it), per light, per room, zone, own group and whole home; an exact Kelvin and percent can be typed. Stripes, moving light, blink, and what a lamp does after a power cut, where the lamp has them.
- Scenes: built-in Reading, Work, Movie, Evening, Dinner, Night and more ready-made ones, the owner's own, plus Hue's scenes. Scope per room, group or whole home.
- Buttons (one press, with Undo), a Clock (wake up, go to sleep, every day, through the day, timers), rooms and groups, switches and sensors, and a mood described in words that the AI turns into a proposal (CONTRACT.md "v1.29", docs/SHORTCUTS.md, AUTOMATIONS.md, DEVICES.md, MOOD.md).
- Words on screen are ones a child of 8 understands: "button", "group of lamps", "Clock"; never "automation", "zone" or "mirek".
- Not possible or not built over Hue's cloud (security functions, entertainment sync, widgets, what a switch button does): docs/HUE.md. Writes that create or delete on a real bridge are unproven.
- Time of day sets the model's atmosphere (sunrise, afternoon, sunset, blue hour, night).
- Truthful state: a command is `pending` until Hue reports the matching state; `unreachable` when Hue says so.
- Demo mode with simulated lights, used by tests and for trying the app without signing in.
- Open: the apartment's real floor plan and photos (the owner offered to provide them). Until then the model is a placeholder layout, labeled as such.
- Open: Hue developer app registration (owner's Philips account) and AWS credentials for the first deploy.

## Evidence on Hand

- The Andon video and its prompts (reference only; no assets copied).
- No real floor plan, photos or Hue inventory yet. Never fabricate the owner's rooms or lamp names; the demo home is labeled demo.

## Product Principles

1. The home is the interface. Controls appear on the model, next to what they control.
2. Never pretend. Show pending, confirmed, or unreachable, from the device's own report.
3. One tap for the common thing; depth on demand.
4. Idle costs nothing: no frames drawn, no polling, when nothing changes or the app is hidden.
5. Contract first: the engine, the app and the backend only share CONTRACT.md.

## The mark

An L drawn as a wall and a floor meeting in a corner, with a warm lamp resting in that corner. It is the letter and what Lumen does in one picture: a room, lit. No bulb, no rays, no glow.

- **Drawing:** `web/public/icons/icon.svg` (64 unit grid) is the only source. `web/src/ui/BrandMark.tsx` and `desktop/src/icon.svg` are copies of it; every PNG, `.ico` and `.icns` is rendered from it (`web/scripts/icons.mjs`, `desktop/scripts/icons.sh`).
- **Geometry:** 8 unit strokes, a 6 unit outer corner and 2 unit end corners that echo the rounded tile, a 16 unit lamp with an even 4 unit gap to the wall and the floor. The figure sits 2 units up and right of centre so it looks centred.
- **Colours:** tile `#1e1813`, L `#f4ede3` (cream, `--text`), lamp a solid vertical blend from `#ffe2b0` to `#f2b35c` (`--accent`). In one colour the lamp takes the L's colour; the gap keeps them apart.
- **Clear space:** at least a quarter of the tile's width on every side, free of other marks and text.
- **Minimum size:** 16 px. Below 24 px drop the tile's edge line and any shadow.
- **Don't:** recolour the lamp to anything but warm light, add a glow or outline, rotate it, or set the L in a typeface.

## Accessibility & Inclusion

Everything reachable in the 3D model is also reachable as a plain list (rooms and lights), with keyboard and screen reader support, 44pt touch targets, and reduced-motion respected.
