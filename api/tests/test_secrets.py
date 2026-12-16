"""Secrets Manager reads (home_api/secrets.py): a value that is not a JSON object reads as empty, and the log says
which secret it was without ever showing the value. Everything runs against moto."""

from __future__ import annotations

import pytest

from home_api.services import Services

SYNTHETIC = "synthetic-not-a-real-secret-4b1e"


@pytest.mark.parametrize("raw", [f'{{"clientId": "{SYNTHETIC}"', f'["{SYNTHETIC}"]'])
def test_a_secret_that_is_not_a_json_object_reads_as_empty_and_is_logged(
    svc: Services, caplog: pytest.LogCaptureFixture, raw: str
) -> None:
    secret_id = svc.settings.hue_client_secret_id
    svc.secrets._client.put_secret_value(SecretId=secret_id, SecretString=raw)
    assert svc.secrets.get_json(secret_id, fresh=True) == {}
    [record] = [r for r in caplog.records if r.getMessage() == "secret is not a JSON object"]
    assert (record.levelname, record.__dict__.get("secretId")) == ("WARNING", secret_id)
    assert all(SYNTHETIC not in str(r.__dict__) for r in caplog.records)


def test_a_good_secret_logs_nothing(svc: Services, caplog: pytest.LogCaptureFixture) -> None:
    secret_id = svc.settings.hue_client_secret_id
    svc.secrets._client.put_secret_value(SecretId=secret_id, SecretString='{"clientId": "a"}')
    assert svc.secrets.get_json(secret_id, fresh=True) == {"clientId": "a"}
    assert "secret is not a JSON object" not in caplog.text
