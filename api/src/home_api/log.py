"""Structured JSON logging. Never pass tokens, the OAuth code or the application key to the logger."""

from __future__ import annotations

from aws_lambda_powertools import Logger

logger = Logger(service="home-api")
