"""
Одноразовый вход в Telegram и сохранение сессии в Credentials

Запуск: python -m services.publications.telegram_login
Telethon запрашивает номер телефона, код и пароль двухэтапной проверки в консоли.
Сессия и api_hash сохраняются в Credentials с доступом только для Publications;
в консоль и журналы они не выводятся.
"""

import argparse
import asyncio
import getpass
import logging
import os
from typing import Final

import httpx
from telethon import TelegramClient
from telethon.sessions import StringSession

from services.common.constant.enums import Service
from services.publications.config import DEFAULT_CREDENTIALS_URL
from services.publications.telegram import API_HASH_SECRET, SESSION_SECRET

logger = logging.getLogger(__name__)

SECRET_NAMES: Final = {
    API_HASH_SECRET: "api_hash приложения Telegram для Publications",
    SESSION_SECRET: "Сессия Telegram для Publications",
}
SECRET_KINDS: Final = {API_HASH_SECRET: "api_key", SESSION_SECRET: "session"}


async def save_secret(client: httpx.AsyncClient, key: str, value: str) -> None:
    """
    Создать запись Credentials или заменить значение существующей с тем же ключом
    """
    found = await client.get("/credentials", params={"key": key})
    found.raise_for_status()
    items = found.json()["items"]
    if items:
        response = await client.patch(
            f"/credentials/{items[0]['id_']}",
            json={"value": value, "allowed_services": [Service.PUBLICATIONS]},
        )
    else:
        response = await client.post(
            "/credentials",
            json={
                "name": SECRET_NAMES[key],
                "kind": SECRET_KINDS[key],
                "value": value,
                "key": key,
                "allowed_services": [Service.PUBLICATIONS],
            },
        )
    response.raise_for_status()


async def login(api_id: int, api_hash: str, credentials_url: str) -> None:
    """
    Войти в аккаунт и сохранить сессию и api_hash в Credentials
    """
    telegram = TelegramClient(StringSession(), api_id, api_hash)
    await telegram.start()
    try:
        me = await telegram.get_me()
        session = telegram.session.save()
    finally:
        await telegram.disconnect()
    async with httpx.AsyncClient(base_url=credentials_url) as client:
        await save_secret(client, API_HASH_SECRET, api_hash)
        await save_secret(client, SESSION_SECRET, session)
    logger.info("Аккаунт %s подключён, сессия сохранена в Credentials", me.first_name)


def main() -> None:
    """
    Прочитать параметры из аргументов, окружения или консоли и выполнить вход
    """
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--api-id", type=int, default=os.getenv("TELEGRAM_API_ID"))
    parser.add_argument(
        "--credentials-url", default=os.getenv("CREDENTIALS_URL", DEFAULT_CREDENTIALS_URL)
    )
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    api_id = args.api_id or int(input("api_id приложения с my.telegram.org: "))
    api_hash = os.getenv("TELEGRAM_API_HASH") or getpass.getpass("api_hash приложения: ")
    asyncio.run(login(api_id, api_hash, args.credentials_url))


if __name__ == "__main__":
    main()
