/**
 * The square code on a Hue lamp or its box (docs/HUE.md "Scanning the code on a lamp"):
 * `HUE:Z:<36 hex> M:<16 hex> D:<..> A:<4 digits>`. M is the lamp's Zigbee address. Z is its install code, a secret:
 * never logged, stored or put in a URL. No checksum is checked here; the bridge checks the code.
 */

export type HueQr = { mac: string; code: string } | { matter: true };

/** What a read code is: a Hue lamp's address (colons, lower case) and code, a Matter code, or neither. */
export function parseHueQr(text: string): HueQr | null {
  const t = text.trim();
  if (/^MT:/i.test(t)) return { matter: true };
  const body = /^HUE:(.*)$/is.exec(t)?.[1];
  if (body === undefined) return null;
  const field = (name: string, length: number) =>
    new RegExp(`(?:^|\\s)${name}\\s*:\\s*([0-9a-f]{${length}})(?=\\s|$)`, 'i').exec(body)?.[1];
  const code = field('Z', 36), mac = field('M', 16);
  if (!code || !mac) return null;
  return { mac: mac.toLowerCase().match(/../g)!.join(':'), code: code.toUpperCase() };
}
