"""
Кастомные хелперы
"""

import httpx
from fastapi import HTTPException
from pydantic import BaseModel, ValidationError


def model_validate_json(
    model_class: BaseModel, json_data: httpx.Response, msg: str = "Invalid response from service"
):
    """
    Валидация JSON данных с использованием Pydantic модели
    """
    try:
        return model_class.model_validate_json(json_data.content)
    except ValidationError as exc:
        raise HTTPException(502, msg) from exc
