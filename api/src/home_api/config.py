from __future__ import annotations

import os
from dataclasses import dataclass


@dataclass(frozen=True)
class Settings:
    table_name: str
    hue_client_secret_id: str
    hue_tokens_secret_id: str
    user_pool_id: str
    version: str
    hue_api_base: str = "https://api.meethue.com"
    hue_devicetype: str = "home-app#aws"

    @staticmethod
    def from_env() -> Settings:
        return Settings(
            table_name=os.environ["TABLE_NAME"],
            hue_client_secret_id=os.environ.get("HUE_CLIENT_SECRET_ID", "home-app/hue-client"),
            hue_tokens_secret_id=os.environ.get("HUE_TOKENS_SECRET_ID", "home-app/hue-tokens"),
            user_pool_id=os.environ.get("USER_POOL_ID", ""),
            version=os.environ.get("APP_VERSION", "dev"),
        )
