"""
Окружение дочерних процессов Worker
"""

import os

CLAUDE_KEYS = frozenset(
    {
        "ANTHROPIC_API_KEY",
        "ANTHROPIC_AUTH_TOKEN",
        "ANTHROPIC_BASE_URL",
        "ANTHROPIC_MODEL",
    }
)
PRIVATE_PREFIXES = ("ANTHROPIC_", "BITRIX_", "TELEGRAM_", "CLAUDE_CODE_")
PRIVATE_SUFFIXES = ("_KEY", "_TOKEN", "_SECRET", "_PASSWORD", "_WEBHOOK_URL")


def sanitized_env(*, claude: bool = False) -> dict[str, str]:
    """
    Убирает секреты интеграций и оставляет Claude только его параметры провайдера
    """
    return {
        name: value
        for name, value in os.environ.items()
        if (claude and name.upper() in CLAUDE_KEYS)
        or not name.upper().startswith(PRIVATE_PREFIXES)
        and not name.upper().endswith(PRIVATE_SUFFIXES)
    }
