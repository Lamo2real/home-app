"""Settings from the Lambda environment (Terraform sets them: infra/api.tf, infra/import.tf, infra/daylight.tf)."""

from __future__ import annotations

import os
from dataclasses import dataclass

from home_api.importer import limits


@dataclass(frozen=True)
class Settings:
    table_name: str
    hue_client_secret_id: str
    hue_tokens_secret_id: str
    user_pool_id: str
    version: str
    hue_api_base: str = "https://api.meethue.com"
    hue_devicetype: str = "home-app#aws"
    import_bucket: str = ""
    import_worker_function: str = ""
    # Claude on Amazon Bedrock (EU inference profile ids); the worker's IAM role is the only credential.
    bedrock_primary_model: str = limits.PRIMARY_MODEL
    bedrock_escalation_model: str = limits.ESCALATION_MODEL
    # AI reads a UTC day may start (docs/LAYOUT-IMPORT.md "Cost guards").
    import_ai_reads_per_day: int = limits.AI_READS_PER_DAY

    @staticmethod
    def from_env() -> Settings:
        return Settings(
            table_name=os.environ["TABLE_NAME"],
            hue_client_secret_id=os.environ.get("HUE_CLIENT_SECRET_ID", "home-app/hue-client"),
            hue_tokens_secret_id=os.environ.get("HUE_TOKENS_SECRET_ID", "home-app/hue-tokens"),
            user_pool_id=os.environ.get("USER_POOL_ID", ""),
            version=os.environ.get("APP_VERSION", "dev"),
            import_bucket=os.environ.get("IMPORT_BUCKET", ""),
            import_worker_function=os.environ.get("IMPORT_WORKER_FUNCTION", ""),
            bedrock_primary_model=os.environ.get("BEDROCK_PRIMARY_MODEL") or limits.PRIMARY_MODEL,
            bedrock_escalation_model=os.environ.get("BEDROCK_ESCALATION_MODEL") or limits.ESCALATION_MODEL,
            import_ai_reads_per_day=_reads_per_day(os.environ.get("IMPORT_AI_READS_PER_DAY")),
        )


def _reads_per_day(value: str | None) -> int:
    """The daily AI-read budget from the environment; the default when unset or not a sensible whole number."""
    try:
        n = int(value or "")
    except ValueError:
        return limits.AI_READS_PER_DAY
    low, high = limits.AI_READS_PER_DAY_RANGE
    return n if low <= n <= high else limits.AI_READS_PER_DAY
