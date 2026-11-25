"""
Кодирование курсоров API
"""

from base64 import b64decode, urlsafe_b64encode

from pydantic import BaseModel


def encode_cursor(payload: BaseModel) -> str:
    """
    Закодировать JSON курсора в строку для URL
    """
    return urlsafe_b64encode(payload.model_dump_json().encode()).decode()


def decode_cursor[PayloadT: BaseModel](token: str, schema: type[PayloadT]) -> PayloadT:
    """
    Декодировать и проверить курсор по переданной схеме
    """
    return schema.model_validate_json(b64decode(token, altchars=b"-_", validate=True))
