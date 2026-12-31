/**
 * Work done once for the same question (docs/LOOK.md "Names and light keys"): the last answer is given again while what it
 * was made from is the same. For sums that take milliseconds on a phone and are asked for at every drawing of Home.
 */
export function keepLast<T>(): (key: string, of: unknown, make: () => T) => T {
  let last: { key: string; of: unknown; value: T } | null = null;
  return (key, of, make) => {
    if (!last || last.key !== key || last.of !== of) last = { key, of, value: make() };
    return last.value;
  };
}
