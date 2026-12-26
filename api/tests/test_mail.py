"""The invite and forgotten-password emails (docs/PEOPLE.md "The invite email")."""

from __future__ import annotations

from typing import Any

import pytest

from home_api import mail

ORIGIN = "https://d111111abcdef8.cloudfront.net"


def cognito(source: str, **attributes: str) -> dict[str, Any]:
    return {
        "triggerSource": source,
        "request": {"userAttributes": attributes, "codeParameter": "{####}", "usernameParameter": "{username}"},
        "response": {"smsMessage": None, "emailMessage": None, "emailSubject": None},
    }


@pytest.fixture(autouse=True)
def origin(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("APP_ORIGIN", ORIGIN + "/")


def test_invite_has_the_placeholders_the_link_and_fits() -> None:
    event = cognito("CustomMessage_AdminCreateUser", name="Sam <3", email="sam+a@example.com")
    out = mail.handler(event, None)["response"]
    message = out["emailMessage"]
    assert out["emailSubject"] == "Your Lumen invite"
    assert "{####}" in message and "{username}" in message
    assert f'href="{ORIGIN}/?invite=1#email=sam%2Ba%40example.com"' in message
    assert "Sam &lt;3" in message and "Sam <3" not in message
    assert "Open Lumen" in message
    assert len(message.encode()) < mail.MAX_MESSAGE
    # Cognito swaps in the password after this; the email must still be under the limit then.
    assert len(message) + 200 < mail.MAX_MESSAGE
    assert "<style" not in message  # inline styles only


def test_the_password_is_never_in_a_link() -> None:
    message = mail.handler(cognito("CustomMessage_AdminCreateUser", email="s@example.com"), None)["response"][
        "emailMessage"
    ]
    for part in message.split('href="')[1:]:
        assert "{####}" not in part.split('"')[0]


def test_forgotten_password_shows_the_code() -> None:
    out = mail.handler(cognito("CustomMessage_ForgotPassword", name="Sam"), None)["response"]
    assert out["emailSubject"] == "Your Lumen code" and "{####}" in out["emailMessage"]
    assert "Hi Sam," in out["emailMessage"]


def test_other_emails_keep_cognitos_words() -> None:
    out = mail.handler(cognito("CustomMessage_VerifyUserAttribute"), None)["response"]
    assert out["emailMessage"] is None


def test_the_email_lists_the_same_steps_as_the_app() -> None:
    """The invite and the app's Getting started list say the same four things, in the same order."""
    import re
    from pathlib import Path

    source = Path(__file__).resolve().parents[2] / "web" / "src" / "lib" / "setup.ts"
    titles = re.findall(r"title: '([^']+)'", source.read_text())
    assert titles == mail.GETTING_STARTED
    message = mail.handler(cognito("CustomMessage_AdminCreateUser", email="s@example.com"), None)["response"][
        "emailMessage"
    ]
    positions = [message.index(t) for t in titles]
    assert positions == sorted(positions)
    assert len(message) + 200 < mail.MAX_MESSAGE
