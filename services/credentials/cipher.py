"""
Шифрование значений мастер-ключами AES-256-GCM
"""

import logging
import os
from base64 import urlsafe_b64decode
from collections.abc import Callable
from dataclasses import dataclass, field
from typing import Final, Protocol, Self
from uuid import UUID

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from services.common.config import secret_setting

KEY_BYTES: Final = 32
NONCE_BYTES: Final = 12

logger = logging.getLogger(__name__)


class CipherError(Exception):
    """
    Значение нельзя расшифровать имеющимися ключами
    """


@dataclass(frozen=True, slots=True)
class Sealed:
    """
    Зашифрованное значение и идентификатор ключа шифрования
    """

    key_id: str
    nonce: bytes
    ciphertext: bytes


@dataclass(frozen=True, slots=True)
class SecretCipher:
    """
    Шифрует активным ключом и расшифровывает любым из настроенных

    Старые ключи остаются в списке, пока все значения не перешифрованы.
    """

    active_key_id: str
    keys: dict[str, bytes] = field(repr=False)

    def __post_init__(self) -> None:
        """
        Проверить наличие активного ключа и длину всех ключей
        """
        if self.active_key_id not in self.keys:
            raise ValueError("Активный ключ отсутствует в списке ключей")
        if any(len(key) != KEY_BYTES for key in self.keys.values()):
            raise ValueError(f"Каждый ключ должен содержать {KEY_BYTES} байта")

    @classmethod
    def from_setting(cls, setting: str) -> Self:
        """
        Разобрать список «id:base64url» через запятую; первый ключ активный
        """
        pairs = [item.strip().split(":", 1) for item in setting.split(",") if item.strip()]
        if not pairs or any(len(pair) != 2 or not pair[0] for pair in pairs):
            raise ValueError("CREDENTIALS_KEYS должен содержать ключи в формате id:base64url")
        try:
            keys = {key_id: urlsafe_b64decode(value) for key_id, value in pairs}
        except ValueError as exc:
            raise ValueError("Ключ CREDENTIALS_KEYS не декодируется из base64url") from exc
        return cls(pairs[0][0], keys)

    @classmethod
    def from_env(cls) -> Self:
        """
        Загрузить ключи из окружения сервиса или файла CREDENTIALS_KEYS_FILE
        """
        return cls.from_setting(secret_setting("CREDENTIALS_KEYS"))

    def seal(self, record_id: UUID, value: str, domain: bytes = b"") -> Sealed:
        """
        Зашифровать значение, привязав его к UUID записи и виду данных

        Домен отличает шифротексты разных таблиц: строку одной таблицы нельзя
        расшифровать, подложив её в другую с тем же UUID.
        """
        nonce = os.urandom(NONCE_BYTES)
        cipher = AESGCM(self.keys[self.active_key_id])
        ciphertext = cipher.encrypt(nonce, value.encode("utf-8"), domain + record_id.bytes)
        return Sealed(self.active_key_id, nonce, ciphertext)

    def open(self, record_id: UUID, sealed: Sealed, domain: bytes = b"") -> str:
        """
        Расшифровать значение записи и проверить его целостность и вид данных
        """
        key = self.keys.get(sealed.key_id)
        if key is None:
            raise CipherError(f"Ключ {sealed.key_id} не настроен")
        try:
            plain = AESGCM(key).decrypt(sealed.nonce, sealed.ciphertext, domain + record_id.bytes)
        except InvalidTag as exc:
            raise CipherError("Значение повреждено или зашифровано другим ключом") from exc
        return plain.decode("utf-8")


class Cipher(Protocol):
    """
    Что сервисам Credentials нужно от шифра записей
    """

    def seal(self, record_id: UUID, value: str, domain: bytes = b"") -> Sealed:
        """
        Зашифровать значение записи активным ключом
        """

    def open(self, record_id: UUID, sealed: Sealed, domain: bytes = b"") -> str:
        """
        Расшифровать значение записи
        """


class ReloadingCipher:
    """
    Шифр, который перечитывает ключи, встретив значение с незнакомым id ключа

    Импорт архива дописывает ключи другого стенда в файл ключей. Так записи из
    архива расшифровываются сразу, без перезапуска сервиса.
    """

    def __init__(self, load: Callable[[], SecretCipher]) -> None:
        """
        Загрузить ключи; ошибка настройки при запуске останавливает сервис
        """
        self._load = load
        self._cipher = load()

    def seal(self, record_id: UUID, value: str, domain: bytes = b"") -> Sealed:
        """
        Зашифровать значение активным ключом
        """
        return self._cipher.seal(record_id, value, domain)

    def open(self, record_id: UUID, sealed: Sealed, domain: bytes = b"") -> str:
        """
        Расшифровать значение, при незнакомом ключе сначала перечитав ключи
        """
        if sealed.key_id not in self._cipher.keys:
            self._reload()
        return self._cipher.open(record_id, sealed, domain)

    def _reload(self) -> None:
        """
        Перечитать ключи; испорченный файл не ломает уже загруженные
        """
        try:
            self._cipher = self._load()
        except (OSError, ValueError) as error:
            logger.warning("Ключи Credentials не перечитаны: %s", error)
