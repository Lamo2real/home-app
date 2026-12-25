/**
 * How pictures are read before they go to the graphics card (docs/LIVE-SUN.md "A first visit"). three.js asks the card for these five
 * numbers each time a part of a picture is sent, and the answer comes only when the card is done with everything before it: on a
 * first visit the page stood still for up to a third of a second each time. Nobody but the page sets them, so they are kept here.
 */
export function rememberUnpack(gl: WebGL2RenderingContext | null | undefined, canvas?: EventTarget) {
  if (typeof WebGL2RenderingContext === 'undefined' || !(gl instanceof WebGL2RenderingContext)) return;
  const known = new Map<number, number>(), set = gl.pixelStorei, get = gl.getParameter;
  const fresh = () => { for (const k of [gl.UNPACK_ROW_LENGTH, gl.UNPACK_IMAGE_HEIGHT, gl.UNPACK_SKIP_PIXELS, gl.UNPACK_SKIP_ROWS, gl.UNPACK_SKIP_IMAGES]) known.set(k, 0); };
  fresh();
  gl.pixelStorei = function (k: number, v: number | boolean) { if (known.has(k)) known.set(k, Number(v)); set.call(this, k, v); };
  gl.getParameter = function (k: number) { return known.get(k) ?? get.call(this, k) as unknown; };
  canvas?.addEventListener('webglcontextrestored', fresh);
}
