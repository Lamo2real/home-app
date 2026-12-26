# People

The owner can add people and looks after everyone. Since v1.17 anyone can also sign up themselves ([SIGNUP.md](SIGNUP.md)); adding a person is the extra way. CONTRACT.md v1.16 and v1.17 have the HTTP API.

## Who is who

| Cognito group | Who | Home |
|---|---|---|
| `owner` | the owner; may open Settings → People | the first home |
| `household` | people who live with the owner | the first home |
| (none) | everyone added from Settings → People | their own, empty at first |

The API reads the groups from the signed token and checks them on the server on every `/api/users` route. No
screen or route can change anyone's groups: only `scripts/enable-people.sh` and `scripts/create-user.sh` do, with the
owner's AWS credentials.

## Switching it on (once)

Run with the owner's admin profile, **before** the first deploy that has this feature:

```bash
AWS_PROFILE=awslab scripts/enable-people.sh <your sign-in email>
```

It updates the permissions boundary (`infra/bootstrap`), creates the two groups and puts you in `owner`. Without it
the deploy stops at the email Lambda, and without the group you would see an empty home of your own. Add
`--household <email>` for each person who already shares your home. Then sign out of Lumen and in again.

## Adding a person

Settings → People → Add a person: a name and an email. Cognito emails them the invite. The temporary password works
for 7 days; "Send the invite again" makes a new one. On their first sign-in they choose their own.

## Isolation

Each request's home comes from the token alone (`homes.py`): the first home for `owner` and `household`, otherwise
the account's `sub`. The shared services hold no home, so code that forgets to pick one fails instead of reading
another's data.

| What | First home | A person's own home |
|---|---|---|
| Table items (layout, scenes, scans, jobs, photos lists, daylight, Hue cache) | as before v1.16 | pk `HOME#<sub>` |
| Photos in S3 | `scans/…`, `rooms/…`, `windows/…`, `underlay/…` | the same folders, then `.u/<sub>/` |
| Place pack (docs/PLACE.md) | `place/…`; for the `owner` only, `household` is refused | `place/.u/<sub>/…`; the person's own |
| Hue tokens | the `home-app/hue-tokens` secret | the item `HOME#<sub>` / `HUELINK` |

Shared by everyone, on purpose: the Hue app's daily call allowance, and the daily budget of AI floor-plan reads
(it is the owner's bill).

## Connecting Hue

A person connects their own Philips Hue bridge in Settings. For them, the link finishes only in the browser that
started it (the `lumen_hue` cookie), so nobody can send another person a link that puts that person's bridge into
their own home.

## Turning off and deleting

- **Turn off**: takes effect on their next request (`account_off`), stops their daylight schedule and signs them
  out. Nothing is deleted; turning them on brings everything back.
- **Delete**: their table items, photos, phone pairing codes and Hue tokens, then the account. If a step fails,
  deleting again finishes it. The table's point-in-time backups keep deleted items for up to 35 days.
- The owner cannot be turned off or deleted, and their email cannot be changed from the app.

## The screen

Settings → People (`ui/settings/People.tsx`, drawing `docs/drawings/people.html`), for the owner only. The demo
shows made-up people and emails nobody. A name change and turning someone off or on show at once and can be undone;
a refusal from the server puts the old value back. Deleting always asks first.

The invite link fills in the email on the sign-in screen (`lib/invite.ts`). The first sign-in asks for the person's
own password.

## On a shared device

What a device keeps about a home (floor-plan picture, import backup, a floor plan change not saved yet, a demo that
was changed, the street round the building and the yes to asking the map for it, photographs, the copy of the place
pack) goes at **sign-out** (`lib/account.ts` `forgetHome`; docs/PLACE.md "On the device"), and again when somebody else
signs in, together with their choices (sky, first view, how the picture lies), and the app starts again. The demo keeps
its picture and import backup under names of its own, so a signed-in home's never show there.

**Several windows** share one sign-in. Each keeps the session it started with: it never renews with a token another
window stored, and only a real sign-in says whose the device is. When the device is signed out or somebody else signs
in, the other windows save nothing more, keep nothing more on the device, and start again (`auth/auth.ts` `follow`).
A session that only ran out is no sign-out: the other windows keep what they have not saved, go to the sign-in page
at their own next renewal, and start again if somebody else then signs in there.
An invite for another address ends (revokes) the session that was there.

## The invite email

`mail.py` is the Cognito custom-message trigger (`infra/mail.tf`). The invite has the temporary password, a big
"Open Lumen" button and three steps; the button opens `<app>/?invite=1#email=<address>`, which fills in the email.
The password is never in a link. "Forgot password" uses the same look.

Cognito sends the mail (`COGNITO_DEFAULT`): no cost, a no-reply AWS address, about 50 emails a day, and no
plain-text part. Sending from your own address needs Amazon SES and a domain you own.
