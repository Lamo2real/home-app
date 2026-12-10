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

- Lights: on/off, brightness, colour temperature, colour (where the bulb supports it), per light, per room, whole home.
- Scenes: built-in Reading, Work, Movie, Evening, Dinner, Night, plus Hue's own scenes per room. Scope per room or whole home.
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

## Accessibility & Inclusion

Everything reachable in the 3D model is also reachable as a plain list (rooms and lights), with keyboard and screen reader support, 44pt touch targets, and reduced-motion respected.
