"""Everything a route needs, built once per warm container. Tests swap in their own with `set_services`."""

from __future__ import annotations

from dataclasses import dataclass, field, replace
from typing import TYPE_CHECKING

import boto3
import httpx
from botocore.config import Config

from home_api.accounts import Accounts
from home_api.automations.store import AutomationStore
from home_api.clock import Clock, SystemClock
from home_api.config import Settings
from home_api.consent import Consents
from home_api.daylight.store import DaylightStore
from home_api.directory_admin import AdminDirectory
from home_api.homes import DEFAULT_HOME, check_home
from home_api.hue.cache import HueCache
from home_api.hue.client import HUE_TIMEOUT, HueClient
from home_api.hue.tokens import TableTokens, TokenManager
from home_api.importer.pairing import PairingStore
from home_api.importer.photos import PhotoBucket
from home_api.importer.store import ImportStore
from home_api.mood.store import MoodStore
from home_api.prefs import PrefsStore
from home_api.secrets import SecretsStore
from home_api.sky import SKY_TIMEOUT, SkyService
from home_api.store import Store
from home_api.users import UserDirectory

if TYPE_CHECKING:
    from mypy_boto3_dynamodb import DynamoDBClient
    from mypy_boto3_lambda import LambdaClient

USER_AGENT = "home-app/1 (+aws-lambda)"


@dataclass
class Services:
    settings: Settings
    clock: Clock
    store: Store
    secrets: SecretsStore
    tokens: TokenManager
    hue: HueClient
    hue_cache: HueCache
    http: httpx.Client
    users: UserDirectory
    sky: SkyService
    imports: ImportStore
    pairings: PairingStore
    photos: PhotoBucket
    lambdas: LambdaClient
    daylight: DaylightStore
    ddb: DynamoDBClient
    accounts: Accounts
    admin: AdminDirectory
    consents: Consents
    prefs: PrefsStore
    automations: AutomationStore
    moods: MoodStore
    home: str | None = None  # None: the shared services; the home's stores refuse to work (homes.Scope)
    _homes: dict[str, Services] = field(default_factory=dict, repr=False)

    def for_home(self, home: str) -> Services:
        """These services for one home. Kept per warm container, so its Hue cache is remembered."""
        scoped = self._homes.get(home)
        if scoped is None:
            check_home(home)
            table, clock = self.settings.table_name, self.clock
            tokens = TokenManager(
                self.secrets,
                self.settings.hue_client_secret_id,
                self.settings.hue_tokens_secret_id,
                self.http,
                clock,
                store=None if home == DEFAULT_HOME else TableTokens(self.ddb, table, home),
            )
            scoped = replace(
                self,
                home=home,
                store=Store(self.ddb, table, clock, home),
                tokens=tokens,
                hue=HueClient(self.http, tokens, clock),
                hue_cache=HueCache(self.ddb, table, clock, home),
                imports=ImportStore(self.ddb, table, clock, home),
                pairings=PairingStore(self.ddb, table, clock, home),
                photos=self.photos.for_home(home),
                daylight=DaylightStore(self.ddb, table, clock, home),
                prefs=PrefsStore(self.ddb, table, home),
                automations=AutomationStore(self.ddb, table, clock, home),
                moods=MoodStore(self.ddb, table, clock, home),
            )
            self._homes[home] = scoped
        return scoped


def build_services(
    settings: Settings,
    clock: Clock | None = None,
    http: httpx.Client | None = None,
    sky_http: httpx.Client | None = None,
) -> Services:
    clock = clock or SystemClock()
    region = boto3.session.Session().region_name or "eu-north-1"
    http = http or httpx.Client(
        base_url=settings.hue_api_base,
        timeout=HUE_TIMEOUT,
        headers={"User-Agent": USER_AGENT},
        follow_redirects=False,
    )
    # Open-Meteo gets its own client: no Hue base URL, and nothing Hue-related can ever ride along.
    sky_http = sky_http or httpx.Client(
        timeout=SKY_TIMEOUT,
        headers={"User-Agent": USER_AGENT},
        follow_redirects=False,
    )
    ddb = boto3.client("dynamodb", region_name=region)
    store = Store(ddb, settings.table_name, clock)
    # Regional virtual-hosted URLs (https://<bucket>.s3.<region>.amazonaws.com), as the site's CSP allows.
    s3 = boto3.client(
        "s3",
        region_name=region,
        endpoint_url=f"https://s3.{region}.amazonaws.com",
        config=Config(signature_version="s3v4", s3={"addressing_style": "virtual"}),
    )
    secrets = SecretsStore(boto3.client("secretsmanager", region_name=region), clock)
    tokens = TokenManager(secrets, settings.hue_client_secret_id, settings.hue_tokens_secret_id, http, clock)
    idp = boto3.client("cognito-idp", region_name=region) if settings.user_pool_id else None
    return Services(
        settings=settings,
        clock=clock,
        store=store,
        secrets=secrets,
        tokens=tokens,
        hue=HueClient(http, tokens, clock),
        hue_cache=HueCache(ddb, settings.table_name, clock),
        http=http,
        users=UserDirectory(idp, settings.user_pool_id),
        sky=SkyService(sky_http, store, clock),
        imports=ImportStore(ddb, settings.table_name, clock),
        pairings=PairingStore(ddb, settings.table_name, clock),
        photos=PhotoBucket(s3, settings.import_bucket),
        lambdas=boto3.client("lambda", region_name=region),
        daylight=DaylightStore(ddb, settings.table_name, clock),
        ddb=ddb,
        accounts=Accounts(ddb, settings.table_name, clock),
        admin=AdminDirectory(idp, settings.user_pool_id),
        consents=Consents(ddb, settings.table_name, clock),
        prefs=PrefsStore(ddb, settings.table_name),
        automations=AutomationStore(ddb, settings.table_name, clock),
        moods=MoodStore(ddb, settings.table_name, clock),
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
