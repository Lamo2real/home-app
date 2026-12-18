/**
 * The deal (docs/SIGNUP.md): Lumen is free; in return the person gets the owner's emails. These words are shown at
 * sign-up and on the gate, and the API records which version was ticked. `api/tests/test_signup.py` keeps them equal
 * to `api/src/home_api/consent.py`. A new wording is a new version, and everyone is asked again.
 */
export const CONSENT_VERSION = '1';
export const CONSENT_WORDING = 'Lumen is free. In return, you get emails from Lumen (news and offers). You can stop them any time, but then Lumen stops working for you.';
