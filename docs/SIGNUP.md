# Sign-up and the emails

Anyone can make a Lumen account. Lumen is free; the price is emails from the owner (news and offers). The owner
chose this: a **required tick**, and **leaving the list ends access**. CONTRACT.md v1.17 has the HTTP API.

> **For the owner to read first.** In the EU, consent that is a condition of using a free service is usually not
> "freely given", so it may not count as valid consent for marketing under GDPR and the ePrivacy rules (in Sweden,
> the Marketing Act also covers emailing consumers). Every marketing email also needs a working unsubscribe link.
> You decided to go ahead; this page does what you asked, keeps a proof of each tick, and makes leaving one tap. Have
> someone who knows the rules read the Terms page before you send anything. Nothing is sent yet.

## What a new person does

1. Opens Lumen and presses **Make an account**: name, email, password.
2. Ticks the box (it cannot be skipped): "Lumen is free. In return, you get emails from Lumen (news and offers). You
   can stop them any time, but then Lumen stops working for you."
3. Gets a 6-digit code by email (Lumen's own words, `mail.py`) and types it. Nothing works before this. **Send a new
   code** sends another.
4. Is signed in, and lands in **Getting started** ([GETTING-STARTED.md](GETTING-STARTED.md)).

The screens are `web/src/ui/SignIn.tsx`; they call Cognito's `SignUp`, `ConfirmSignUp` and `ResendConfirmationCode`
(`web/src/auth/auth.ts`). `SignUp` sends only `name` as an attribute: the app may not write `email`, and Cognito fills
it in from the username. **Make an account** is not offered on an invite's link.

Nobody gets stuck half way:

- A phone may load Lumen again while the person reads their email: the code screen comes back (kept in the tab).
  After that the password is no longer in memory, so they type it once to sign in.
- Signing in, or making the account again, before the code was typed sends a new code and asks for it. If the new
  code is refused (too many), the code screen still opens: an earlier code works.
- Making the account again with another password still leads to the code. The first password stays; **Forgot
  password** changes it.
- An address that already has a finished account says so and offers **Sign in**.

The owner has nothing to do per sign-up. **Add a person** in Settings → People still works, for someone who should
not make their own account.

## The consent record

`CONSENTS` / `SUB#<sub>` in the table, one per account, outside the person's home: `subscribed`, `at`, `version`
(the wording they saw; `consent.py` `WORDINGS`, the same words as `web/src/lib/consent.ts`, kept equal by a test),
`how` (`signup`, `retick`, `stop`, `link`), the wording itself, and the last 20 changes in `events`. It is the
source of truth. The record is deleted with the account.

The tick is made in the browser right after the first sign-in (`how: "signup"`; the box was ticked before the code
step, and kept in the tab until then, never with the password). If someone makes an account some other way, the tab
was lost, or saving the tick failed, they have no record, and the gate below asks them to tick. So the rule is
enforced on the server, not in the sign-up form.

A new wording is a new version. Everyone who ticked an older one is gated until they tick the new words.

## The gate

No record, or `subscribed: false`, or an old version: every route that touches a home answers **403
`consent_required`** (`routes/common.py` `home()`; the phone camera's `/api/snap/*` asks the same of the
code's home, `routes/snap.py`). Turning such a person off and on leaves their daylight lamps alone (`people.py`). `GET /api/me` still works and says so (`consent`), and the web
app then shows one screen in place of everything else (`web/src/ui/ConsentGate.tsx`): **the box** with the exact words
(`web/src/lib/consent.ts`), never ticked for the person, and **Start**; or **Sign out**; or **Delete my account**, which
asks first. After the tick Lumen starts again. When the words have changed since the page was loaded (409
`consent_version`) the box goes away and **Show the new words** loads Lumen again. The owner and the
`household` group are never gated. Stopping the emails also stops the person's daylight worker; ticking again starts
it as it was.

Someone the owner adds has no record either, so they see the gate once, after choosing their password, and tick.

## Stop emails, and the unsubscribe link

- Settings → **Stop emails** warns what happens (Lumen stops working until they tick again) and asks first. Then the
  gate screen is all there is. The row is only there for an account that gets the emails: not the owner, the household
  or the demo.
- `POST /api/unsubscribe` takes a signed token and needs no sign-in. The token is `v1.<sub>.<hmac>`; the key is a
  random value kept in the table (`SECRET` / `UNSUBSCRIBE`), made on first use. `unsubscribe_url()` builds the page
  link `…/unsubscribe#t=<token>` (the token is after `#`, so no log has it), and the same token works as the
  `List-Unsubscribe` URL with `List-Unsubscribe-Post: List-Unsubscribe=One-Click` (RFC 8058). The page asks for one
  tap, then posts (`web/src/ui/UnsubscribePage.tsx`); nothing is sent before the tap, since mail programs open links by
  themselves. No expiry: an old email must still work.

## The owner's list

Settings → People shows everyone who signed up: name, email, signed-up date, subscribed or not and the date, with
search, sorting and the count of subscribers. **Download the email list (CSV)** has subscribed people only (the
current wording), with names made safe against spreadsheet formulas. Someone who signed up and never typed their
code is not listed.

## Deleting my account

Settings → Me → **Delete my account**, and on the gate screen. It removes the home, photos, Hue link, consent record
and the account (`people.erase`), the same as the owner's delete. The owner and household can't delete themselves
here, and Settings → Me has no such button for them. Backups keep deleted data for up to 35 days.

The API turns the account off before it erases, so a try that breaks half way can't be made again by the person: the
web never reads "turned off" as "deleted" (`lib/consent.ts`) and sends them to the owner, who finishes it in Settings →
People.

## Limits for strangers

- The email code is required (Cognito's `auto_verified_attributes`); an account that never confirms does nothing and
  is not listed.
- Each person other than the owner's home may start **5 AI floor-plan reads a UTC day**
  (`limits.AI_READS_PER_PERSON_PER_DAY`), on top of the global 40: 429 `user_daily_limit`.
- Hue's own back-off and the shared 50,000 calls a day are unchanged. Cognito's own sign-up throttling applies.
- Cognito's default sender sends about 50 emails a day, so more than about 50 sign-ups a day will wait for the next
  day's codes. A verified domain and SES lift that; there is none yet, and no marketing mail is sent.

## What is not built yet

Sending the marketing emails (needs a domain and SES, and a plain-text part in the emails). The list, the consent
proof and the unsubscribe link are ready for it.

## Terms and privacy

`/terms` (`web/src/ui/TermsPage.tsx`; public, no sign-in): what is collected, who else gets some of it, the email deal,
how to stop and how to delete, in plain words, marked **draft** for the owner to check. It is not legal advice. **Terms
and privacy** under the box, on the sign-up screen and the gate, opens it in a new tab, so what was typed stays. A
change to what Lumen keeps, or to who gets it, changes that page too.

Before it stops being a draft it needs what only the owner can write: who runs Lumen (the data controller), how to
reach them, the legal reason for each use, and the person's rights (see, correct, take with them, complain to the
authority).
