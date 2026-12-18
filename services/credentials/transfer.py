"""
Шифрование файла экспорта паролем пользователя форматом резервных копий

Файл выгрузки шифруется тем же потоковым AES-256-GCM с ключом из scrypt, что и копии
стенда, поэтому отдельной криптографии у Credentials нет.
"""

from base64 import b64decode, b64encode
from io import BytesIO
from typing import Final

from services.common.backup_format.crypto import (
    BackupCryptoError,
    DecryptingReader,
    EncryptingWriter,
    WrongPassphraseError,
)

__all__ = ["TransferFileError", "open_export", "seal_export"]

WRONG_PASSPHRASE: Final = "Пароль не подходит к файлу экспорта"
DAMAGED_FILE: Final = "Файл экспорта повреждён или это не выгрузка учётных данных"


class TransferFileError(ValueError):
    """
    Зашифрованный файл экспорта нельзя открыть: неверный пароль или повреждение
    """


def seal_export(content: bytes, passphrase: str) -> str:
    """
    Зашифровать файл экспорта паролем и вернуть результат в base64
    """
    target = BytesIO()
    writer = EncryptingWriter(target, passphrase)
    writer.write(content)
    writer.finish()
    return b64encode(target.getvalue()).decode("ascii")


def open_export(data: str, passphrase: str) -> bytes:
    """
    Расшифровать файл экспорта из base64

    Raises:
        TransferFileError: пароль не подходит, файл обрезан, изменён или не в base64
    """
    try:
        sealed = b64decode(data, validate=True)
        return DecryptingReader(BytesIO(sealed), passphrase).read()
    except WrongPassphraseError:
        raise TransferFileError(WRONG_PASSPHRASE) from None
    except (ValueError, BackupCryptoError):
        # binascii.Error и не-ASCII строка в base64 — разновидности ValueError
        raise TransferFileError(DAMAGED_FILE) from None
