"""Everything a route needs, built once per warm container. Tests swap in their own with `set_services`."""

from __future__ import annotations

from dataclasses import dataclass

import boto3
import httpx

from home_api.clock import Clock, SystemClock
from home_api.config import Settings
from home_api.hue.client import HueClient
from home_api.hue.tokens import TokenManager
from home_api.secrets import SecretsStore
from home_api.store import Store
from home_api.users import UserDirectory

HUE_TIMEOUT = httpx.Timeout(8.0, connect=4.0)


@dataclass
class Services:
    settings: Settings
    clock: Clock
    store: Store
    secrets: SecretsStore
    tokens: TokenManager
    hue: HueClient
    http: httpx.Client
    users: UserDirectory


def build_services(settings: Settings, clock: Clock | None = None, http: httpx.Client | None = None) -> Services:
    clock = clock or SystemClock()
    region = boto3.session.Session().region_name or "eu-north-1"
    http = http or httpx.Client(
        base_url=settings.hue_api_base,
        timeout=HUE_TIMEOUT,
        headers={"User-Agent": "home-app/1 (+aws-lambda)"},
        follow_redirects=False,
    )
    secrets = SecretsStore(boto3.client("secretsmanager", region_name=region), clock)
    tokens = TokenManager(secrets, settings.hue_client_secret_id, settings.hue_tokens_secret_id, http, clock)
    return Services(
        settings=settings,
        clock=clock,
        store=Store(boto3.client("dynamodb", region_name=region), settings.table_name, clock),
        secrets=secrets,
        tokens=tokens,
        hue=HueClient(http, tokens),
        http=http,
        users=UserDirectory(
            boto3.client("cognito-idp", region_name=region) if settings.user_pool_id else None,
            settings.user_pool_id,
        ),
    )


_services: Services | None = None


def get_services() -> Services:
    global _services
    if _services is None:
        _services = build_services(Settings.from_env())
    return _services


def set_services(services: Services | None) -> None:
    global _services
    _services = services
