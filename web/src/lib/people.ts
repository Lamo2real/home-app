/** Settings → People, the parts that need no screen (docs/PEOPLE.md): checks, words and list order. */
import type { Person } from '../../../shared/contract';

/** The name and email as the API keeps them. */
export const cleanName = (name: string) => name.trim().replace(/\s+/g, ' ');
export const cleanEmail = (email: string) => email.trim().toLowerCase();

/** What is wrong with what was typed, in plain words, or null. The API checks the same (routes/users.py). */
export function checkPerson(name: string, email: string): string | null {
  const n = cleanName(name);
  if (!n) return 'Type their name.';
  if (n.length > 60 || /[<>]/.test(n)) return 'Use a shorter name, without < or >.';
  const e = cleanEmail(email);
  if (e.length > 128 || !/^[^\s@"'<>\\]+@[^\s@"'<>\\]+\.[^\s@"'<>\\]+$/.test(e)) return 'Type their email, like name@example.com.';
  return null;
}

export const displayName = (p: Person) => p.name || p.email;
export const initial = (p: Person) => (displayName(p).trim()[0] ?? '?').toUpperCase();

export const STATUS_WORDS: Record<Person['status'], string> = {
  invited: 'Invited · not signed in yet',
  active: 'Active',
  off: 'Turned off',
};

export function homeWords(p: Person): string {
  if (p.role === 'owner') return p.you ? 'You · the owner' : 'Owner';
  return p.role === 'household' ? 'Shares your home' : 'Has their own home';
}

/** The owner first, then by name: the API's order, kept after a change on this screen. */
export function sortPeople(people: readonly Person[]): Person[] {
  const rank = (p: Person) => (p.role === 'owner' ? 0 : 1);
  return [...people].sort((a, b) => rank(a) - rank(b) || displayName(a).localeCompare(displayName(b)));
}

/** The list with `person` put in, or in place of the one with the same id. */
export const withPerson = (people: readonly Person[], person: Person) =>
  sortPeople([...people.filter((p) => p.id !== person.id), person]);

/** What deleting them does, said before it happens. */
export function deleteWords(p: Person): string {
  return p.role === 'member'
    ? 'Their home, their photos and their light connection are deleted too. This can’t be undone.'
    : 'They can’t sign in any more. Your home and photos stay. This can’t be undone.';
}

const ERRORS: Record<string, string> = {
  email_taken: 'Someone already uses that email.',
  email_not_sent: 'The email didn’t go. Check the address.',
  email_limit: 'That’s all the emails for today. Try again tomorrow.',
  too_busy: 'Too many tries at once. Wait a moment.',
  already_active: 'They have already signed in.',
  person_off: 'Turn them on first.',
  no_person: 'That person isn’t there any more.',
  owner_protected: 'The owner can’t be changed that way.',
  not_owner: 'Only the owner can do this.',
  network: 'No connection. Check your internet and try again.',
};

export function peopleErrorText(e: unknown): string {
  const code = (e as { code?: unknown } | null)?.code;
  return (typeof code === 'string' && ERRORS[code]) || 'That didn’t work. Try again.';
}
