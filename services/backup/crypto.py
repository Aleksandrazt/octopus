"""
Потоковое шифрование файла копии паролем: AES-256-GCM по блокам, ключ из scrypt

Формат описан в docs/backup.md. Каждый блок аутентифицирован отдельно, номер блока и
признак последнего блока входят в nonce, поэтому перестановка, подмена и обрезка
файла обнаруживаются при чтении.
"""

import hashlib
import hmac
import os
import struct
from dataclasses import dataclass
from typing import BinaryIO, Final, Self

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.scrypt import Scrypt

MAGIC: Final = b"CNDBAK1\n"
HEADER: Final = struct.Struct(">8sBBB16s7sI16s")
SALT_BYTES: Final = 16
NONCE_PREFIX_BYTES: Final = 7
TAG_BYTES: Final = 16
KEY_BYTES: Final = 32
VERIFIER_BYTES: Final = 16
VERIFIER_LABEL: Final = b"octopus-backup-passphrase"
DEFAULT_CHUNK_BYTES: Final = 1024 * 1024
DEFAULT_LOG_N: Final = 17
DEFAULT_R: Final = 8
DEFAULT_P: Final = 1
MAX_LOG_N: Final = 20
MAX_R: Final = 16
MAX_P: Final = 4
MAX_CHUNK_BYTES: Final = 16 * 1024 * 1024
FINAL_FLAG: Final = b"\x01"
MIDDLE_FLAG: Final = b"\x00"


class BackupCryptoError(Exception):
    """
    Файл копии нельзя расшифровать
    """


class WrongPassphraseError(BackupCryptoError):
    """
    Пароль не подходит к файлу копии
    """


@dataclass(frozen=True, slots=True)
class KdfParams:
    """
    Параметры scrypt, которыми из пароля получен ключ
    """

    log_n: int = DEFAULT_LOG_N
    r: int = DEFAULT_R
    p: int = DEFAULT_P

    def check_limits(self) -> None:
        """
        Отказаться от параметров, которые потребуют чрезмерных памяти и времени
        """
        if not (1 <= self.log_n <= MAX_LOG_N and 1 <= self.r <= MAX_R and 1 <= self.p <= MAX_P):
            raise BackupCryptoError("Заголовок копии содержит недопустимые параметры scrypt")


@dataclass(frozen=True, slots=True)
class _Header:
    """
    Заголовок файла копии
    """

    kdf: KdfParams
    salt: bytes
    nonce_prefix: bytes
    chunk_bytes: int
    verifier: bytes

    def pack(self) -> bytes:
        """
        Байты заголовка в начале файла; они же — дополнительные данные каждого блока
        """
        return HEADER.pack(
            MAGIC,
            self.kdf.log_n,
            self.kdf.r,
            self.kdf.p,
            self.salt,
            self.nonce_prefix,
            self.chunk_bytes,
            self.verifier,
        )

    @classmethod
    def unpack(cls, data: bytes) -> Self:
        """
        Разобрать заголовок и проверить его поля
        """
        if len(data) != HEADER.size:
            raise BackupCryptoError("Файл слишком короткий для копии «Осьминога»")
        magic, log_n, r, p, salt, prefix, chunk_bytes, verifier = HEADER.unpack(data)
        if magic != MAGIC:
            raise BackupCryptoError(
                "Файл не является копией «Осьминога» или его версия не известна"
            )
        kdf = KdfParams(log_n=log_n, r=r, p=p)
        kdf.check_limits()
        if not 0 < chunk_bytes <= MAX_CHUNK_BYTES:
            raise BackupCryptoError("Заголовок копии содержит недопустимый размер блока")
        return cls(kdf, salt, prefix, chunk_bytes, verifier)


def _derive(passphrase: str, salt: bytes, kdf: KdfParams) -> tuple[bytes, bytes]:
    """
    Ключ шифрования и ключ проверки пароля из одного вызова scrypt
    """
    material = Scrypt(salt=salt, length=KEY_BYTES * 2, n=2**kdf.log_n, r=kdf.r, p=kdf.p).derive(
        passphrase.encode("utf-8")
    )
    return material[:KEY_BYTES], material[KEY_BYTES:]


def _verifier(check_key: bytes, salt: bytes) -> bytes:
    """
    Значение, по которому неверный пароль отличается от повреждённого файла
    """
    return hmac.new(check_key, VERIFIER_LABEL + salt, hashlib.sha256).digest()[:VERIFIER_BYTES]


def _nonce(prefix: bytes, index: int, final: bool) -> bytes:
    """
    Nonce блока: случайный префикс файла, номер блока и признак последнего блока
    """
    return prefix + struct.pack(">I", index) + (FINAL_FLAG if final else MIDDLE_FLAG)


class EncryptingWriter:
    """
    Файловый объект только для записи: шифрует всё записанное в целевой поток

    finish() обязательно вызывается в конце: он пишет последний блок, без которого
    файл считается обрезанным.
    """

    def __init__(
        self,
        target: BinaryIO,
        passphrase: str,
        *,
        kdf: KdfParams | None = None,
        chunk_bytes: int = DEFAULT_CHUNK_BYTES,
    ) -> None:
        """
        Вывести ключ из пароля и записать заголовок
        """
        kdf = kdf or KdfParams()
        salt = os.urandom(SALT_BYTES)
        key, check_key = _derive(passphrase, salt, kdf)
        self._header = _Header(
            kdf, salt, os.urandom(NONCE_PREFIX_BYTES), chunk_bytes, _verifier(check_key, salt)
        )
        self._aad = self._header.pack()
        self._cipher = AESGCM(key)
        self._target = target
        self._buffer = bytearray()
        self._index = 0
        self._finished = False
        target.write(self._aad)

    def write(self, data: bytes) -> int:
        """
        Добавить данные; полные блоки сразу шифруются и уходят в целевой поток
        """
        if self._finished:
            raise ValueError("Запись после finish()")
        self._buffer += data
        while len(self._buffer) > self._header.chunk_bytes:
            chunk = bytes(self._buffer[: self._header.chunk_bytes])
            del self._buffer[: self._header.chunk_bytes]
            self._emit(chunk, final=False)
        return len(data)

    def finish(self) -> None:
        """
        Зашифровать остаток как последний блок
        """
        if not self._finished:
            self._emit(bytes(self._buffer), final=True)
            self._buffer.clear()
            self._finished = True

    def _emit(self, chunk: bytes, *, final: bool) -> None:
        """
        Зашифровать один блок и записать его
        """
        nonce = _nonce(self._header.nonce_prefix, self._index, final)
        self._target.write(self._cipher.encrypt(nonce, chunk, self._aad))
        self._index += 1


class DecryptingReader:
    """
    Файловый объект только для чтения: расшифровывает поток копии по блокам

    Данные блока отдаются только после проверки его подписи. Если файл обрезан или
    изменён, чтение завершается ошибкой BackupCryptoError, а не тихим концом данных.
    """

    def __init__(self, source: BinaryIO, passphrase: str) -> None:
        """
        Прочитать заголовок и проверить пароль
        """
        raw_header = source.read(HEADER.size)
        self._header = _Header.unpack(raw_header)
        key, check_key = _derive(passphrase, self._header.salt, self._header.kdf)
        if not hmac.compare_digest(self._header.verifier, _verifier(check_key, self._header.salt)):
            raise WrongPassphraseError("Пароль не подходит к этой копии")
        self._aad = raw_header
        self._cipher = AESGCM(key)
        self._source = source
        self._sealed = self._header.chunk_bytes + TAG_BYTES
        self._pending = source.read(self._sealed)
        self._plain = bytearray()
        self._index = 0
        self._done = False

    def read(self, size: int = -1) -> bytes:
        """
        Вернуть до size расшифрованных байт; пустой результат — конец данных
        """
        while not self._done and (size < 0 or len(self._plain) < size):
            self._plain += self._next_chunk()
        size = len(self._plain) if size < 0 else min(size, len(self._plain))
        data = bytes(self._plain[:size])
        del self._plain[:size]
        return data

    def _next_chunk(self) -> bytes:
        """
        Расшифровать следующий блок; последний определяется по концу файла
        """
        sealed = self._pending
        self._pending = self._source.read(self._sealed)
        final = not self._pending
        if len(sealed) < TAG_BYTES or (not final and len(sealed) != self._sealed):
            raise BackupCryptoError("Файл копии обрезан или повреждён")
        nonce = _nonce(self._header.nonce_prefix, self._index, final)
        try:
            chunk = self._cipher.decrypt(nonce, sealed, self._aad)
        except InvalidTag as error:
            raise BackupCryptoError("Файл копии обрезан или повреждён") from error
        self._index += 1
        self._done = final
        return chunk
