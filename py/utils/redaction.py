from __future__ import annotations

import re

_URL_CREDENTIALS = re.compile(
    r"(?P<scheme>\b[a-z][a-z0-9+.-]*://)(?P<credentials>[^/\s@]+)@",
    re.IGNORECASE,
)
_PROXY_AUTHORIZATION = re.compile(
    r"(?P<label>proxy-authorization\s*[:=]\s*)(?P<value>[^\s,;]+(?:\s+[^\s,;]+)?)",
    re.IGNORECASE,
)


def redact_sensitive_text(value: object) -> str:
    text = str(value)
    text = _URL_CREDENTIALS.sub(lambda match: match.group("scheme") + "***@", text)
    return _PROXY_AUTHORIZATION.sub(
        lambda match: match.group("label") + "***", text
    )
