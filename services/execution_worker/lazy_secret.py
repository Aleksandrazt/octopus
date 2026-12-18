"""
Секрет Worker из переменной окружения или файла secrets-init
"""

import os
from collections.abc import Mapping
from dataclasses import dataclass, field
from typing import Self

from services.common.config import FILE_SUFFIX, secret_setting


@dataclass(slots=True)
class LazySecret:
    """
    Читает секрет при первом обращении и запоминает только непустое значение

    Если secrets-init ещё не выпустил файл, следующее обращение прочитает его снова
    без перезапуска Worker.
    """

    variable: str
    env: Mapping[str, str]
    _value: str = field(default="", repr=False)

    @classmethod
    def from_env(cls, variable: str, default_file: str) -> Self:
        """
        Берёт окружение процесса и файл по умолчанию, если NAME_FILE не задан
        """
        env = dict(os.environ)
        env.setdefault(f"{variable}{FILE_SUFFIX}", default_file)
        return cls(variable, env)

    def __call__(self) -> str:
        """
        Текущее значение секрета или пустая строка, если его ещё нет
        """
        if not self._value:
            try:
                self._value = secret_setting(self.variable, self.env)
            except OSError:
                self._value = ""
        return self._value
