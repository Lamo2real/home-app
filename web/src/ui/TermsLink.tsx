/**
 * The way to `/terms` from the box (docs/SIGNUP.md "Terms and privacy"). A new tab, so what was typed here stays.
 * It is beside the box's label, never inside it: pressing it must not tick.
 */
export function TermsLink() {
  return (
    <a className="auth-terms" href="/terms" target="_blank" rel="noopener">
      Terms and privacy<span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}
