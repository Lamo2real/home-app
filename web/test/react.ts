// Draws one component into the page for a test, and takes it away again.
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let box: HTMLElement | null = null;

export async function draw(node: ReactNode): Promise<HTMLElement> {
  if (!box) { box = document.body.appendChild(document.createElement('div')); root = createRoot(box); }
  await act(async () => root!.render(node));
  return box;
}

export async function undraw() {
  await act(async () => root?.unmount());
  box?.remove();
  root = null;
  box = null;
}

export const press = (el: Element) => act(async () => { (el as HTMLElement).click(); });

/** A button by its whole name: `aria-label`, or else its words. */
export function named(el: Element, name: string | RegExp): HTMLButtonElement {
  const is = (s: string) => (typeof name === 'string' ? s === name : name.test(s));
  const found = [...el.querySelectorAll('button')].find((b) => is(b.getAttribute('aria-label') ?? (b.textContent ?? '').trim()));
  if (!found) throw new Error(`no button ${name}`);
  return found;
}

/** Moves a slider as a hand does: React only hears a value set through the input's own setter. */
export async function slide(input: HTMLInputElement, value: number) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, String(value));
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
