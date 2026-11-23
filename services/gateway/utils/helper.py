"""
Проверка ответов зависимых сервисов
"""

import httpx
from pydantic import BaseModel


def parse_json_response[ModelT: BaseModel](
    model_class: type[ModelT], response: httpx.Response
) -> ModelT:
    """
    Прочитать JSON ответа по схеме Pydantic
    """
    return model_class.model_validate_json(response.content)
