"""
Согласованные бюджеты выполнения команд и ожидания решения
"""

import os
from typing import Final

INTEGRATION_REQUEST_SECONDS: Final = 5
GATEWAY_RESPONSE_MARGIN_SECONDS: Final = 2


def seconds(name: str, default: int) -> int:
    """
    Читает положительный таймаут в секундах
    """
    value = int(os.environ.get(name, default))
    if value <= 0:
        raise ValueError(f"{name} должен быть больше нуля")
    return value


def ai_request_timeout() -> int:
    """
    Возвращает бюджет одного запроса к AI-провайдеру
    """
    return seconds("AI_REQUEST_SECONDS", 120)


def telegram_request_timeout() -> int:
    """
    Возвращает бюджет планирования публикации в Telegram с загрузкой иллюстраций
    """
    return seconds("TELEGRAM_REQUEST_SECONDS", 60)


def development_lookup_timeout() -> int:
    """
    Возвращает бюджет запроса метаданных проекта
    """
    return seconds("DEVELOPMENT_LOOKUP_SECONDS", 3)


def git_command_timeout() -> int:
    """
    Возвращает общий бюджет Git-команд одной задачи
    """
    return seconds("GIT_COMMAND_SECONDS", 8)


def verification_timeout() -> int:
    """
    Добавляет к бюджету Worker запас доставки и ожидания в очереди
    """
    return (
        development_lookup_timeout()
        + git_command_timeout()
        + seconds("WORKER_RESPONSE_MARGIN_SECONDS", 4)
        + seconds("VERIFICATION_QUEUE_SECONDS", 15)
    )


def decision_timeout() -> int:
    """
    Добавляет к бюджету проверки запас на запись решения и ответ
    """
    return verification_timeout() + seconds("DECISION_RESPONSE_MARGIN_SECONDS", 2)
