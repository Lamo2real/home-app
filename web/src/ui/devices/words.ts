/** What a switch, sensor or lamp is called on screen (docs/DEVICES.md): plain words, nothing Hue does not send. */
import { Box, Lightbulb, Plug, Radar, Router, ToggleRight, type LucideIcon } from 'lucide-react';
import type { Device, DeviceCategory } from '../../../../shared/contract';

export const KIND: Record<DeviceCategory, { word: string; Sign: LucideIcon }> = {
  switch: { word: 'Switch', Sign: ToggleRight },
  sensor: { word: 'Sensor', Sign: Radar },
  light: { word: 'Lamp', Sign: Lightbulb },
  plug: { word: 'Plug', Sign: Plug },
  bridge: { word: 'Hue Bridge', Sign: Router },
  other: { word: 'Other thing', Sign: Box },
};

export type Filter = 'all' | 'switch' | 'sensor' | 'light';
export const FILTERS: readonly { id: Filter; word: string; none: string }[] = [
  { id: 'all', word: 'All', none: 'Nothing here yet.' },
  { id: 'switch', word: 'Switches', none: 'No switches yet.' },
  { id: 'sensor', word: 'Sensors', none: 'No sensors yet.' },
  { id: 'light', word: 'Lamps', none: 'No lamps yet.' },
];

const ORDER: DeviceCategory[] = ['switch', 'sensor', 'light', 'plug', 'bridge', 'other'];

/** The devices a filter key shows, switches and sensors first. A plug is with the lamps; the bridge only under All. */
export function filtered(devices: readonly Device[], filter: Filter): Device[] {
  return devices
    .filter((d) => filter === 'all' || d.category === filter || (filter === 'light' && d.category === 'plug'))
    .sort((a, b) => ORDER.indexOf(a.category) - ORDER.indexOf(b.category) || a.name.localeCompare(b.name));
}

/** Null when the device has no battery, or does not say how full it is. */
export function batteryWords(battery: Device['battery']): string | null {
  switch (battery?.state) {
    case 'normal': return 'Battery is fine';
    case 'low': return 'Battery is low';
    case 'critical': return 'Battery is very low';
    default: return null;
  }
}

/** A switch that only speaks to the bridge (`unidirectional_incoming`) answers. */
export const silent = (d: Pick<Device, 'connectivity'>) => d.connectivity === 'disconnected' || d.connectivity === 'connectivity_issue';

/** The three answers to "How easily it notices?": 0, half of the most, the most; and the one that is nearest now. */
export function senses(motion: Device['motion']): { word: string; value: number; now: boolean }[] {
  const max = motion?.maxSensitivity, now = motion?.sensitivity;
  if (max == null || now == null || max < 1) return [];
  const values = [...new Set([0, Math.round(max / 2), max])];
  const words = values.length === 3 ? ['A little', 'Normal', 'A lot'] : ['A little', 'A lot'];
  const nearest = values.reduce((best, v) => (Math.abs(v - now) < Math.abs(best - now) ? v : best));
  return values.map((value, i) => ({ word: words[i]!, value, now: value === nearest }));
}

export function buttonWords(buttons: number | undefined): string {
  if (!buttons) return 'Choose what its buttons do in the Hue app.';
  return buttons === 1 ? '1 button. Choose what it does in the Hue app.' : `${buttons} buttons. Choose what they do in the Hue app.`;
}

/** What is worth saying under a device's name, besides what it is and where. */
export function troubles(d: Device): { text: string; warn: boolean }[] {
  const out: { text: string; warn: boolean }[] = [];
  const battery = batteryWords(d.battery);
  if (battery) out.push({ text: battery, warn: d.battery!.state !== 'normal' });
  if (silent(d)) out.push({ text: 'Not answering', warn: true });
  if (d.update === 'ready_to_install') out.push({ text: 'New software is ready', warn: false });
  if (d.update === 'installing') out.push({ text: 'Updating now', warn: false });
  return out;
}
