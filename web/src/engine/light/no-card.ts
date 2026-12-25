/**
 * Is there a graphics card? (docs/LIVE-SUN.md "Without a graphics card".) The one answer for the whole engine, known before
 * any shader is built: a remote desktop or a test machine works every point out on the processor, and gets the plain drawing.
 *
 * The browser usually says it: the renderer's name. Safari hides the name on every machine ("Apple GPU"). Apple's own chips
 * all read one kind of packed picture that no processor drawing does, so a phone or a Mac is known by that at once. Only what is
 * left, an unknown machine that hides its name, does one small sum on a canvas of its own, against the clock.
 */
import { readItem } from '../../lib/storage';

type GL = WebGL2RenderingContext;

const SOFTWARE = /swiftshader|llvmpipe|softpipe|software|basic render/i;
/** A name that says nothing about the machine. */
const HIDDEN = /^(apple gpu|webkit webgl|mozilla|)$/i;

/** The sum: so many points, each with so many steps. Measured: 2 ms on a new Mac's graphics chip, 21 ms on all of its
 * processor's cores; a test machine has a few slow ones. In doubt it counts as a graphics card: nobody loses the full look by mistake. */
const SIDE = 256, STEPS = 1024;
/** Slower than this at its best, ms: no graphics card. */
export const SLOW_MS = 25;
const RUNS = 3;

/** Whether a renderer's name is one that draws on the processor. */
export const softwareDrawn = (name: string) => SOFTWARE.test(name);

/** The answer from what is known. `time`: does the sum and says how long each run took, ms; asked only when nothing else tells. */
export function drawsWithoutCard(name: string, apple: boolean, time: () => number[]): boolean {
  if (softwareDrawn(name)) return true;
  if (!HIDDEN.test(name.trim()) || apple) return false;
  // The best run counts: a busy moment makes a quick machine slow, nothing makes a slow one quick.
  const runs = time();
  return runs.length > 0 && Math.min(...runs) > SLOW_MS;
}

/** The renderer's name: Chrome and Safari keep it in an extension, Firefox says it straight away. */
function nameOf(gl: GL): string {
  const said = String(gl.getParameter?.(gl.RENDERER) ?? '');
  if (!/^webkit/i.test(said)) return said;
  const more = gl.getExtension?.('WEBGL_debug_renderer_info');
  return more ? String(gl.getParameter(more.UNMASKED_RENDERER_WEBGL)) : said;
}

/** The sum, on a canvas of its own. The first run also builds the shader: it is not counted. Empty when it cannot be done. */
function timeRuns(): number[] {
  const gl = document.createElement('canvas').getContext('webgl2', { antialias: false, depth: false });
  if (!gl) return [];
  try {
    const p = gl.createProgram()!, part = (kind: number, text: string) => { const s = gl.createShader(kind)!; gl.shaderSource(s, `#version 300 es\n${text}`); gl.compileShader(s); gl.attachShader(p, s); };
    part(gl.VERTEX_SHADER, 'void main() { gl_Position = vec4(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0, 0.0, 1.0); }');
    part(gl.FRAGMENT_SHADER, `precision highp float; out vec4 c;
void main() { vec4 a = gl_FragCoord * 0.01; for (int i = 0; i < ${STEPS}; i++) a = fract(a * 1.37 + sin(a.yzwx) * 0.7); c = a; }`);
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) return [];
    gl.useProgram(p);
    const out = new Uint8Array(4), runs: number[] = [];
    const run = (side: number) => {
      const t = performance.now();
      gl.canvas.width = gl.canvas.height = side;
      gl.viewport(0, 0, side, side);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      // Reading a point back waits until the drawing is done.
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, out);
      return performance.now() - t;
    };
    run(1);
    for (let i = 0; i < RUNS; i++) runs.push(run(SIDE));
    return runs;
  } catch { return []; } finally { gl.getExtension('WEBGL_lose_context')?.loseContext(); }
}

/** The page's own sum, done once at most. */
let timed: number[] | null = null;
let plain = false;

/** The answers given: each question to the card about itself waits until it is done with all it was sent, a quarter of a second in the middle of the first picture. */
const said = new WeakMap<GL, boolean>();

/** Whether this renderer draws without a graphics card. Asked first by the engine, before anything is drawn, and the card is asked only that once. */
export function noCard(gl: GL | null | undefined): boolean {
  if (!gl) return false;
  const known = said.get(gl);
  if (known !== undefined) return known;
  const apple = () => !!(gl.getExtension?.('WEBGL_compressed_texture_pvrtc') ?? gl.getExtension?.('WEBKIT_WEBGL_compressed_texture_pvrtc'));
  const name = nameOf(gl);
  const none = drawsWithoutCard(name, HIDDEN.test(name.trim()) && apple(), () => (timed ??= timeRuns()));
  said.set(gl, none);
  return none;
}

/** Materials made from now on are the plain ones (the engine says so once, at its start). */
export function drawPlain(on: boolean) { plain = on; }
/** Whether everything is drawn plainly here: three's own shaders, flat colours. */
export const drawsPlain = () => plain;

/** This device: 'on' draws the street even without a graphics card (its own browser test), 'off' never. */
export const STREET_KEY = 'lumen.street';
let streets: boolean | null = null;
/** Whether this device draws the street, asked without the 3D home (Settings): the same answer as StreetHost's. Asked once. */
export function drawsStreet(): boolean {
  const wish = readItem(STREET_KEY);
  if (wish === 'on' || wish === 'off') return wish === 'on';
  if (streets !== null) return streets;
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    streets = !!gl && !noCard(gl);
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  } catch { streets = false; }
  return streets;
}
