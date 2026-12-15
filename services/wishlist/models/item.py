"""
Описание таблицы планируемых покупок
"""

from datetime import date, datetime
from decimal import Decimal
from typing import Final
from uuid import UUID

from sqlalchemy import (
    CheckConstraint,
    Computed,
    Date,
    DateTime,
    Index,
    Numeric,
    String,
    Text,
    Uuid,
    func,
)
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column

from services.common.db.types import pg_enum
from services.wishlist.enums import WishPriority, WishStatus

SCHEMA: Final = "wishlist"
PRICE_PRECISION: Final = 12
PRICE_SCALE: Final = 2
CATEGORY_LENGTH: Final = 100
# Ключ сортировки по цене: валюта и цена в копейках с нулями слева, например RUB:0000001849050.
# Цены в разных валютах без курса не сравнить, поэтому сначала группа валюты, внутри — цена;
# позиции без цены получают пустой ключ и при сортировке по возрастанию идут первыми
PRICE_CENTS_DIGITS: Final = PRICE_PRECISION + 1
PRICE_ORDER_EXPRESSION: Final = (
    f"coalesce(currency || ':' || lpad((price * 100)::bigint::text, {PRICE_CENTS_DIGITS}, '0'), '')"
)
PRICE_ORDER_LENGTH: Final = 3 + 1 + PRICE_CENTS_DIGITS


class Base(DeclarativeBase):
    """
    Общая декларативная модель таблиц Wishlist
    """


class WishlistItem(Base):
    """
    Планируемая покупка
    """

    __tablename__ = "items"
    __table_args__ = (
        CheckConstraint("length(trim(title)) > 0", name="ck_items_title_not_blank"),
        CheckConstraint("price IS NULL OR price >= 0", name="ck_items_price_not_negative"),
        CheckConstraint(
            "price IS NULL OR currency IS NOT NULL", name="ck_items_price_has_currency"
        ),
        CheckConstraint(
            "purchased_at IS NULL OR status = 'purchased'",
            name="ck_items_purchased_at_for_purchased",
        ),
        Index("ix_items_status", "status"),
        {"schema": SCHEMA},
    )

    id_: Mapped[UUID] = mapped_column(
        "id", Uuid, primary_key=True, server_default=func.gen_random_uuid()
    )
    title: Mapped[str] = mapped_column(String(200))
    description: Mapped[str | None] = mapped_column(Text)
    url: Mapped[str | None] = mapped_column(Text)
    price: Mapped[Decimal | None] = mapped_column(Numeric(PRICE_PRECISION, PRICE_SCALE))
    currency: Mapped[str | None] = mapped_column(String(3))
    category: Mapped[str | None] = mapped_column(String(CATEGORY_LENGTH))
    priority: Mapped[WishPriority] = mapped_column(
        pg_enum(WishPriority, "wish_priority", SCHEMA), server_default=WishPriority.MEDIUM.value
    )
    status: Mapped[WishStatus] = mapped_column(
        pg_enum(WishStatus, "wish_status", SCHEMA), server_default=WishStatus.PLANNED.value
    )
    target_date: Mapped[date | None] = mapped_column(Date)
    purchased_at: Mapped[date | None] = mapped_column(Date)
    price_order: Mapped[str] = mapped_column(
        String(PRICE_ORDER_LENGTH, collation="C"),
        Computed(PRICE_ORDER_EXPRESSION, persisted=True),
    )
    # Позиции без категории при сортировке по категории идут первыми
    category_rank: Mapped[str] = mapped_column(
        String(CATEGORY_LENGTH), Computed("coalesce(category, '')", persisted=True)
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now()
    )
