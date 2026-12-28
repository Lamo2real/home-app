/**
 * "After a power cut" for more than one lamp (CONTRACT.md "v1.29 HTTP API", docs/LOOK.md "The lamp panel"): each lamp
 * is sent what it can do, and a long list goes in several requests. Pure.
 */
import type { CommandResult, Light, PowerUp } from '../../../shared/contract';
import { ProviderError } from '../providers/types';
import { WARM_WHITE } from './groups';
import { clamp } from './math';

/** The setting as this lamp can take it: a lamp without colour gets a warm white instead of one. */
export function powerFor(setting: PowerUp, light: Light): PowerUp {
  if (setting.preset !== 'custom') return setting;
  const { brightness, xy, mirek, ...rest } = setting;
  const out: PowerUp = { ...rest };
  if (brightness !== undefined && light.supports.dimming) out.brightness = brightness;
  if (xy && light.supports.color) out.xy = xy;
  else if ((xy || mirek !== undefined) && light.supports.ct) out.mirek = clamp(mirek ?? WARM_WHITE, ...light.mirekRange);
  return out;
}

/**
 * Sends each part in turn and puts the answers together. The server refuses a request only when none of its lamps took
 * the setting; said of one part among others, that is just those lamps.
 */
export async function powerUpInParts(
  parts: readonly (readonly [string[], PowerUp])[], send: (lightIds: string[], setting: PowerUp) => Promise<CommandResult[]>,
): Promise<CommandResult[]> {
  const out: CommandResult[] = [];
  let refusal: unknown, refused = 0;
  for (const [lightIds, setting] of parts) {
    try {
      out.push(...await send(lightIds, setting));
    } catch (e) {
      if (!(e instanceof ProviderError && e.code === 'hue_power_unavailable')) throw e;
      refusal = e;
      refused++;
      out.push(...lightIds.map((id): CommandResult => ({ target: { type: 'light', id }, ok: false, error: 'rejected' })));
    }
  }
  if (refused && refused === parts.length) throw refusal;
  return out;
}
