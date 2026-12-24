"""
Ограничения полей записей, общие для контрактов API и таблиц
"""

from typing import Final

TEXT_LENGTH: Final = 2000
# Ключ сервиса хранится строкой: новый сервис добавляется без миграции типа
AREA_LENGTH: Final = 32
KIND_LENGTH: Final = 16
PROJECT_NAME_LENGTH: Final = 100
AREA_TITLE_LENGTH: Final = 100
CONTENT_TYPE_LENGTH: Final = 100
# Столько скриншотов принимает одна запись: больше для бага не нужно
MAX_IMAGES_PER_TASK: Final = 10
