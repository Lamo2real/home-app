# Lumen

Your apartment as a live 3D model, and every Philips Hue lamp in it. Tap a lamp in the model and the real one follows. One tap on a scene changes a room or the whole home. A change shows as pending until the bulb itself confirms it.

Runs as an installable web app: a bottom tab bar on iPhone, a sidebar on MacBook and large monitors.

Try it without signing in: `npm run dev`, then open http://localhost:5173/?demo=1 (simulated lights), or http://localhost:5173/tour?demo=1 for the home tour.

## How it fits together

| Part | What | Where |
| --- | --- | --- |
| Contract | The only thing the parts share: data shapes, engine API, HTTP API | [CONTRACT.md](CONTRACT.md) |
| 3D engine | three.js, renders only when something changes, cut-away walls, lamp light in the bulb's real colour | [web/src/engine](web/src/engine) |
| App | React + TypeScript, PWA, demo provider and Hue provider behind one interface | [web/src](web/src) |
| API | Python 3.13 on Lambda: Hue Remote API (OAuth, CLIP v2), layout and scenes in DynamoDB | [api](api) |
| Infra | Terraform: CloudFront + S3, API Gateway, Lambda, DynamoDB, Secrets Manager, Cognito, GitHub OIDC | [infra](infra) |
| Hue notes | Sources, what is verified, hardware checklist | [docs/HUE.md](docs/HUE.md) |
| Deploy | Ordered runbook | [docs/DEPLOY.md](docs/DEPLOY.md) |
| People | The owner adds people; each gets their own home | [docs/PEOPLE.md](docs/PEOPLE.md) |
| Sign-up | Anyone can sign up; the price is the owner's emails | [docs/SIGNUP.md](docs/SIGNUP.md) |
| Getting started | A new person sets everything up alone, step by step | [docs/GETTING-STARTED.md](docs/GETTING-STARTED.md) |
| Home tour | Press **Tour** on Home: the plan in blueprint blue, the walls rise, then one room at a time with its real light and sizes | [docs/TOUR.md](docs/TOUR.md) |

## Develop

```bash
npm install
npm run dev                 # web app on :5173 (demo mode without /config.json)
npm test                    # web unit tests
npm run test:e2e            # browser tests: iPhone 17, MacBook Pro 14" and 16", 32" monitor; screenshots in review/
scripts/tests/run.sh        # owner scripts, offline (fake aws/terraform)
cd api && uv run pytest     # API tests
```

Every pull request runs the **Check** workflow (web unit and browser tests, API, scripts, Terraform). Pushes to `main` deploy through **Deploy**, which runs the same Check first and deploys only if it passes, through GitHub OIDC; no AWS keys are stored in GitHub. Sign-in is Lumen's own screen against Cognito (no hosted login page). Owner setup, the `awslab` MFA profile and connecting the bridge: [docs/DEPLOY.md](docs/DEPLOY.md).

## Credits

The surfaces, skies, furniture, maps and code Lumen is made with, and who made them: [CREDITS.md](CREDITS.md). The app shows the same list in Settings, Credits.

## Status

- The home model starts as a demo apartment; draw or edit your own in **Plan** ([docs/LAYOUT-EDITOR.md](docs/LAYOUT-EDITOR.md)) or build it from your floor plan and photos ([docs/LAYOUT-IMPORT.md](docs/LAYOUT-IMPORT.md)).
- The Hue integration matches Philips' documented shapes. Its automated tests were removed on 2026-12-12; the owner tests Hue by hand with the checklist in [docs/HUE.md](docs/HUE.md). No test can reach the real Hue: guards in `api/tests/conftest.py` and `web/e2e/test.ts` refuse those connections.
