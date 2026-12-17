"""
Слияние списков мастер-ключей Credentials двух стендов

Список хранится в файле credentials_keys в формате «id:base64url» через запятую, первый
ключ активный. Каждый стенд создаёт свой первый ключ с id k1, поэтому одинаковые id у
разных ключей — обычное дело. Ключ из архива с занятым id получает новый id, а записи
архива переписываются на него; id ключа не входит в аутентифицированные данные
шифротекста, поэтому записи после этого расшифровываются.
"""

import hashlib
from dataclasses import dataclass, field
from typing import Final

KEY_SEPARATOR: Final = ","
ID_SEPARATOR: Final = ":"
IMPORTED_ID_PREFIX: Final = "i"
IMPORTED_ID_HASH_LENGTH: Final = 10


class KeyringError(Exception):
    """
    Список ключей повреждён
    """


@dataclass(frozen=True, slots=True)
class KeyringMerge:
    """
    Итог слияния: новый текст файла, переименование id ключей архива и добавленные id
    """

    text: str = field(repr=False)
    renamed: dict[str, str]
    added: tuple[str, ...]

    @property
    def changed(self) -> bool:
        """
        Нужно ли переписать файл ключей стенда
        """
        return bool(self.added)


def parse_keyring(text: str) -> list[tuple[str, str]]:
    """
    Пары (id, значение) в исходном порядке; значение не декодируется
    """
    pairs = [item.strip().split(ID_SEPARATOR, 1) for item in text.split(KEY_SEPARATOR)]
    result = [(pair[0], pair[1]) for pair in pairs if len(pair) == 2 and pair[0] and pair[1]]
    if len(result) != len([item for item in text.split(KEY_SEPARATOR) if item.strip()]):
        raise KeyringError("Список ключей Credentials повреждён: ожидается id:base64url")
    return result


def format_keyring(pairs: list[tuple[str, str]]) -> str:
    """
    Текст файла ключей из пар (id, значение)
    """
    return KEY_SEPARATOR.join(f"{key_id}{ID_SEPARATOR}{value}" for key_id, value in pairs)


def merge_keyring(current: str, incoming: str) -> KeyringMerge:
    """
    Добавить к ключам стенда ключи архива; активный ключ стенда остаётся первым

    Ключ, который уже есть на стенде под любым id, не дублируется: записи архива
    переписываются на его id. Новый ключ с занятым id получает id из его отпечатка.
    """
    pairs = parse_keyring(current)
    by_value = {value: key_id for key_id, value in pairs}
    used_ids = {key_id for key_id, _ in pairs}
    renamed: dict[str, str] = {}
    added: list[str] = []
    for key_id, value in parse_keyring(incoming):
        if value in by_value:
            renamed[key_id] = by_value[value]
            continue
        new_id = key_id if key_id not in used_ids else _imported_id(value, used_ids)
        pairs.append((new_id, value))
        by_value[value] = new_id
        used_ids.add(new_id)
        renamed[key_id] = new_id
        added.append(new_id)
    return KeyringMerge(format_keyring(pairs), renamed, tuple(added))


def _imported_id(value: str, used_ids: set[str]) -> str:
    """
    Устойчивый id ключа из архива по его отпечатку; при совпадении добавляется номер
    """
    digest = hashlib.sha256(value.encode("utf-8")).hexdigest()[:IMPORTED_ID_HASH_LENGTH]
    candidate = f"{IMPORTED_ID_PREFIX}{digest}"
    number = 1
    while candidate in used_ids:
        number += 1
        candidate = f"{IMPORTED_ID_PREFIX}{digest}-{number}"
    return candidate
