"""Lumen's account emails: the Cognito "custom message" trigger, `home_api.mail.handler` (docs/PEOPLE.md "The
invite email"). Cognito sends the mail; this only writes it.

Table layout and inline styles, so Gmail, Outlook and Apple Mail show the same thing; solid background colours on
every cell, so a mail app that darkens it stays readable. Cognito replaces `{####}` with the password or code
(and `{username}`, which it insists on, with its own id: it is kept out of sight). Cognito's own sender has no
way to add a plain-text part.

Kept import-light on purpose: Cognito waits only 5 seconds, cold start included.
"""

from __future__ import annotations

import os
from html import escape
from typing import Any
from urllib.parse import quote

MAX_MESSAGE = 20_000  # Cognito's limit for the message

INK, PAPER, CARD, SOFT, ACCENT = "#1f2430", "#f3efe8", "#ffffff", "#6b7080", "#ffb547"
FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif"
MONO = "'SF Mono',Menlo,Consolas,'Courier New',monospace"


def _row(inner: str, padding: str = "0 32px 16px", align: str = "left") -> str:
    return f'<tr><td align="{align}" bgcolor="{CARD}" style="padding:{padding};background:{CARD};">{inner}</td></tr>'


def _text(words: str, size: int = 17, colour: str = INK, weight: int = 400) -> str:
    return (
        f'<p style="margin:0;font-family:{FONT};font-size:{size}px;line-height:1.5;font-weight:{weight};'
        f'color:{colour};">{words}</p>'
    )


def _button(label: str, url: str) -> str:
    return (
        '<table role="presentation" border="0" cellpadding="0" cellspacing="0" style="margin:0 auto;"><tr>'
        f'<td align="center" bgcolor="{ACCENT}" style="background:{ACCENT};border-radius:14px;">'
        f'<a href="{escape(url)}" target="_blank" style="display:inline-block;padding:18px 44px;font-family:{FONT};'
        f'font-size:20px;font-weight:700;color:{INK};text-decoration:none;">{label}</a></td></tr></table>'
    )


def _secret(value: str) -> str:
    return (
        '<table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%"><tr>'
        f'<td align="center" bgcolor="{PAPER}" style="background:{PAPER};border:2px dashed {ACCENT};'
        f"border-radius:14px;padding:18px 8px;font-family:{MONO};font-size:24px;font-weight:700;color:{INK};"
        f'word-break:break-all;">{value}</td></tr></table>'
    )


def _steps(steps: list[str]) -> str:
    rows = "".join(
        '<tr><td width="40" valign="top" style="padding:0 0 12px;">'
        '<table role="presentation" border="0" cellpadding="0" cellspacing="0"><tr>'
        f'<td width="28" height="28" align="center" bgcolor="{INK}" style="background:{INK};border-radius:14px;'
        f'font-family:{FONT};font-size:15px;font-weight:700;color:{CARD};">{n}</td></tr></table></td>'
        f'<td valign="top" style="padding:2px 0 12px;">{_text(words)}</td></tr>'
        for n, words in enumerate(steps, 1)
    )
    return f'<table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%">{rows}</table>'


def _page(preview: str, title: str, rows: str, footer: str) -> str:
    return (
        '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">'
        '<meta name="viewport" content="width=device-width,initial-scale=1">'
        '<meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark">'
        f"<title>{title}</title></head>"
        f'<body style="margin:0;padding:0;background:{PAPER};">'
        f'<div style="display:none;max-height:0;overflow:hidden;">{preview}</div>'
        f'<table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%" bgcolor="{PAPER}" '
        f'style="background:{PAPER};"><tr><td align="center" style="padding:24px 12px;">'
        '<table role="presentation" border="0" cellpadding="0" cellspacing="0" width="100%" '
        'style="max-width:480px;">'
        f'<tr><td align="center" bgcolor="{INK}" style="background:{INK};border-radius:20px 20px 0 0;padding:28px;">'
        f"{_text('Lumen', 24, ACCENT, 700)}</td></tr>"
        f"{_row(_text(title, 26, INK, 700), '28px 32px 16px')}{rows}"
        f'<tr><td bgcolor="{CARD}" style="background:{CARD};border-radius:0 0 20px 20px;padding:8px 32px 28px;">'
        f"{_text(footer, 14, SOFT)}</td></tr>"
        "</table></td></tr></table></body></html>"
    )


def sign_in_link(origin: str, email: str) -> str:
    """The sign-in screen with the email filled in. The address is after `#`, so no server ever sees it, and the
    password is never in a link."""
    return f"{origin.rstrip('/')}/?invite=1#email={quote(email, safe='')}"


# The steps of the app's Getting started list, word for word (web/src/lib/setup.ts; test_mail.py keeps them equal).
GETTING_STARTED = [
    "Put Lumen on this device",
    "Connect your lights",
    "Say where your home is",
    "Draw your floor plan",
    "Put your lamps in their rooms",
    "Try a scene",
]


def invite(name: str, email: str, origin: str, username: str, password: str) -> tuple[str, str]:
    url = sign_in_link(origin, email)
    hello = f"Hi {escape(name)}," if name else "Hi,"
    rows = (
        _row(_text(f"{hello} you can now use Lumen to see your home and switch your lights."))
        + _row(_steps(["Press <b>Open Lumen</b>.", "Type this password.", "Choose your own password. Done!"]))
        + _row(_text("Your password", 14, SOFT, 700), "4px 32px 6px")
        + _row(_secret(password))
        + _row(_button("Open Lumen", url), "8px 32px 20px", "center")
        + _row(_text("Then Lumen shows you six small steps, one at a time:", 16, INK, 700), "8px 32px 10px")
        + _row(_steps(GETTING_STARTED))
        + _row(_text(f"Your email is <b>{escape(email)}</b>", 15, SOFT))
        # Cognito refuses the message without the username placeholder; it is not something anyone needs.
        + f'<tr><td style="display:none;font-size:0;line-height:0;max-height:0;overflow:hidden;">{username}</td></tr>'
    )
    footer = "The password works for 7 days. If you weren't expecting this, you can ignore it."
    return "Your Lumen invite", _page("Open Lumen and choose your own password.", "You're invited", rows, footer)


def reset(name: str, code: str) -> tuple[str, str]:
    hello = f"Hi {escape(name)}," if name else "Hi,"
    rows = _row(_text(f"{hello} type this code in Lumen, then choose a new password.")) + _row(_secret(code))
    footer = "The code works for 1 hour. If you didn't ask for it, you can ignore this email."
    return "Your Lumen code", _page("Your code to choose a new password.", "New password", rows, footer)


def signup(name: str, code: str) -> tuple[str, str]:
    """The 6-digit code that finishes making an account (docs/SIGNUP.md)."""
    hello = f"Hi {escape(name)}," if name else "Hi,"
    rows = (
        _row(_text(f"{hello} type this code in Lumen to finish making your account."))
        + _row(_secret(code))
        + _row(_text("Then you sign in, and Lumen shows you six small steps, one at a time.", 16))
    )
    footer = "The code works for 24 hours. If you didn't make a Lumen account, you can ignore this email."
    return "Your Lumen code", _page("Your code to finish making your Lumen account.", "Welcome to Lumen", rows, footer)


def handler(event: dict[str, Any], context: object) -> dict[str, Any]:
    request = event.get("request") or {}
    attributes = request.get("userAttributes") or {}
    name, email = str(attributes.get("name") or ""), str(attributes.get("email") or "")
    code = str(request.get("codeParameter") or "{####}")
    source = event.get("triggerSource")
    if source == "CustomMessage_AdminCreateUser":
        username = str(request.get("usernameParameter") or "{username}")
        subject, message = invite(name, email, os.environ["APP_ORIGIN"], username, code)
    elif source in ("CustomMessage_SignUp", "CustomMessage_ResendCode"):
        subject, message = signup(name, code)
    elif source == "CustomMessage_ForgotPassword":
        subject, message = reset(name, code)
    else:
        return event  # anything else keeps Cognito's own words
    event.setdefault("response", {}).update(emailSubject=subject, emailMessage=message)
    return event
