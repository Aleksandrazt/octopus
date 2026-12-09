"""
Правило даты фактической покупки
"""

from datetime import date

from services.wishlist.enums import WishStatus
from services.wishlist.schema.item import CreateWish, UpdateWish


def with_purchase_date[RecordT: (CreateWish, UpdateWish)](record: RecordT, today: date) -> RecordT:
    """
    Согласовать дату покупки с новым статусом

    Переход в «куплено» без даты получает текущую дату, другие статусы очищают её.
    Без смены статуса запись не меняется: согласованность проверяет база.
    """
    if "status" not in record.model_fields_set:
        return record
    if record.status != WishStatus.PURCHASED:
        return record.model_copy(update={"purchased_at": None})
    if record.purchased_at is None:
        return record.model_copy(update={"purchased_at": today})
    return record
