"""The API's one error type (CONTRACT.md section 7): every non-2xx answer is `{"error": {"code", "message"}}`."""

from __future__ import annotations


class ApiError(Exception):
    """An error that maps to `{ "error": { "code", "message" } }` with an HTTP status (CONTRACT.md section 7)."""

    def __init__(self, status: int, code: str, message: str) -> None:
        super().__init__(message)
        self.status = status
        self.code = code
        self.message = message


def not_linked() -> ApiError:
    return ApiError(409, "hue_not_linked", "Hue is not connected. Open Settings and connect Hue.")
