/** The link in the invite email, `/?invite=1#email=<address>` (docs/PEOPLE.md "The invite email"). */

/** The invited address, or null for any other page load. The password is never in the link. */
export function readInvite(search: string, hash: string): string | null {
  if (!new URLSearchParams(search).has('invite')) return null;
  const email = new URLSearchParams(hash.replace(/^#/, '')).get('email')?.trim().toLowerCase() ?? '';
  return email.length <= 128 && /^[^\s@"'<>\\]+@[^\s@"'<>\\]+\.[^\s@"'<>\\]+$/.test(email) ? email : null;
}
