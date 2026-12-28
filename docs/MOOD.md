# Tell me a mood

Say how it should feel, and Lumen asks Claude (on Amazon Bedrock) for an idea: a scene, a time for the Clock, or both.
It only proposes. No lamp changes and nothing is saved until **Try it** or **Keep it**.

Contract: CONTRACT.md v1.29 "AI: describe a mood". The server side is in docs/HUE.md "Describe a mood"
(`api/src/home_api/mood/`, `routes/mood.py`). On the web: `web/src/ui/mood/MoodBox.tsx`, `lib/mood.ts` (pure),
`styles/mood.css`, `state/mood.ts` (the job and its polling). Tests: `web/test/mood.test.ts`,
`web/test/mood-box.test.ts`, `web/e2e/hue-mood.spec.ts`. Drawing: `docs/drawings/hue-mood.html` (UI-MOOD-001).

## Where it is

On **Scenes**, under the row of rooms. It asks for the room picked there, or for the whole home.

## Asking

- A field, "Like: cosy for a film" (300 letters at most), and **Go**. Return does the same.
- Four picture keys: **Cosy**, **Homework**, **Party**, **Sleepy**. One press asks.
- While it works: "Thinking…", words only. Go and the four keys rest. You can leave the page; the idea is there
  when you come back.
- The app looks again every 2 s. After 20 s it says "Still thinking…" and shows **Stop**. It gives up after 6 minutes
  ("That took too long. Try again."): a model call may take 300 s. A look that does not get through is tried again; five
  in a row give up.

## The idea

- The sentence Claude wrote, then what it made: up to five dots of light with the scene's name and its room, and for a
  time one line such as "Wake up at 7:00, school days".
- **Try it** puts the light on the lamps at once (of that room only, when a room was picked). The Undo bar says
  "Warm evening is on." An idea that is only a time has no Try it: there is nothing to show now.
- **Keep it** saves the scene to **Your scenes** and the time to the **Clock**, then says where they are. If saving
  does not work, the idea stays and the message at the top says why. With 100 scenes it rests and says so.
- **No thanks** closes it. A light already tried stays: Undo takes it back.

## When it cannot

| What happened | What you see |
| --- | --- |
| The AI is not switched on | The server's sentence under the keys; the field, Go and the four keys rest. |
| There are no lamps in the room | "There are no lamps there." and the same rest. |
| The day's ideas are used up, Hue is busy, the request failed | The server's sentence in the message at the top. |
| The job failed | The job's sentence in the box. You can ask again. |
| Hue is not connected, or still loading | No box; the page says why. |

## Kept simple

- The words "automation" and "mode" never show. A time the model gave no name is named for what it does.
- No movement of its own: nothing animates while it waits, so nothing has to stop for reduced motion.
- Every key is at least 48 px, with the default arrow and the one click sound.
