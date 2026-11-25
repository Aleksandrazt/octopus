"""
Настройки асинхронных тестов
"""

import asyncio
import sys

import pytest


@pytest.fixture
def anyio_backend():
    """
    Использовать цикл событий, совместимый с Psycopg на Windows
    """
    if sys.platform == "win32":
        return "asyncio", {"loop_factory": asyncio.SelectorEventLoop}
    return "asyncio"
