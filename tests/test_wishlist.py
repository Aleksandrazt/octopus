"""
Проверки схем, правил и API планируемых покупок
"""

from datetime import date
from decimal import Decimal
from uuid import uuid4

import httpx
import pytest
from pydantic import ValidationError

from services.wishlist.enums import WishStatus
from services.wishlist.main import app
from services.wishlist.purchase_policy import with_purchase_date
from services.wishlist.schema.item import CreateWish, UpdateWish, WishListQuery
from tests.postgres import migrate_service

TODAY = date(2026, 12, 9)


def test_create_normalizes_fields():
    """
    Обрезать название, привести валюту к верхнему регистру и сохранить ссылку строкой
    """
    record = CreateWish(
        title=" Ноутбук ", price="1500.50", currency="rub", url="https://shop.test/x"
    )
    assert record.title == "Ноутбук"
    assert record.currency == "RUB"
    assert record.price == Decimal("1500.50")
    assert record.model_dump()["url"] == "https://shop.test/x"


@pytest.mark.parametrize(
    "payload",
    [
        {"title": " "},
        {"title": "x", "price": "10"},
        {"title": "x", "price": "-1", "currency": "RUB"},
        {"title": "x", "price": "1.005", "currency": "RUB"},
        {"title": "x", "currency": "RU"},
        {"title": "x", "url": "ftp://shop.test"},
    ],
)
def test_create_rejects_invalid_values(payload):
    """
    Отклонить пустое название, цену без валюты, неверную сумму, валюту и ссылку
    """
    with pytest.raises(ValidationError):
        CreateWish(**payload)


def test_patch_rejects_null_for_required_fields():
    """
    Не допускать null у названия, приоритета и статуса
    """
    for field in ("title", "priority", "status"):
        with pytest.raises(ValidationError):
            UpdateWish(**{field: None})
    assert UpdateWish(price=None).model_dump(exclude_unset=True) == {"price": None}


@pytest.mark.parametrize(
    ("record", "expected"),
    [
        (UpdateWish(status=WishStatus.PURCHASED), {"status": "purchased", "purchased_at": TODAY}),
        (
            UpdateWish(status=WishStatus.PURCHASED, purchased_at=date(2026, 1, 1)),
            {"status": "purchased", "purchased_at": date(2026, 1, 1)},
        ),
        (
            UpdateWish(status=WishStatus.CANCELLED, purchased_at=date(2026, 1, 1)),
            {"status": "cancelled", "purchased_at": None},
        ),
        (UpdateWish(category="Дом"), {"category": "Дом"}),
    ],
)
def test_purchase_date_policy(record, expected):
    """
    Заполнить дату при покупке, очистить при другом статусе и не трогать без статуса
    """
    assert with_purchase_date(record, TODAY).model_dump(exclude_unset=True) == expected


def test_list_query_sort_and_filters():
    """
    Выделить фильтры и сортировку из параметров списка
    """
    query = WishListQuery(status=["planned"], sort_by="price", direction="desc", limit=5)
    assert query.filters().model_dump() == {
        "status": [WishStatus.PLANNED],
        "priority": None,
        "category": None,
    }
    sort = query.sort()
    assert sort is not None and sort.field.attribute == "price_rank" and sort.descending
    assert WishListQuery().sort() is None


@pytest.fixture(scope="module")
def migrated_postgres():
    """
    Подготовить схему Wishlist в тестовой базе
    """
    migrate_service("wishlist", "wishlist")


@pytest.fixture
async def client(migrated_postgres):
    """
    Запустить приложение Wishlist с реальной базой
    """
    async with (
        app.router.lifespan_context(app),
        httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as client,
    ):
        yield client


@pytest.mark.anyio
async def test_wishlist_api_crud(client):
    """
    Создать, прочитать, изменить и удалить покупку через HTTP
    """
    response = await client.post(
        "/wishlist/items",
        json={"title": "Велосипед", "price": "45000", "currency": "rub", "priority": "high"},
    )
    assert response.status_code == 201
    item_id = response.json()["id"]
    url = f"/wishlist/items/{item_id}"
    try:
        item = (await client.get(url)).json()
        assert item["status"] == "planned" and item["currency"] == "RUB"
        assert item["price"] == "45000.00" and item["purchased_at"] is None

        assert (await client.patch(url, json={"status": "purchased"})).status_code == 200
        assert (await client.get(url)).json()["purchased_at"] is not None
        assert (await client.patch(url, json={"status": "in_progress"})).status_code == 200
        assert (await client.get(url)).json()["purchased_at"] is None

        conflict = await client.patch(url, json={"purchased_at": "2026-01-01"})
        assert conflict.status_code == 409
        assert (await client.patch(url, json={"currency": None})).status_code == 409
        assert (await client.patch(url, json={"title": None})).status_code == 422
        assert (await client.patch(f"/wishlist/items/{uuid4()}", json={})).status_code == 404
    finally:
        deleted = await client.post("/wishlist/items/bulk-delete", json=[item_id, str(uuid4())])
    assert deleted.json() == {"deleted": 1}
    assert (await client.get(url)).status_code == 404


@pytest.mark.anyio
@pytest.mark.parametrize(
    ("sort_by", "direction", "expected"),
    [
        ("price", "asc", ["none", "cheap", "expensive"]),
        ("price", "desc", ["expensive", "cheap", "none"]),
        ("priority", "asc", ["cheap", "none", "expensive"]),
        ("title", "desc", ["none", "expensive", "cheap"]),
    ],
)
async def test_wishlist_api_sorting_and_cursor(client, sort_by, direction, expected):
    """
    Пройти список по курсору с сортировкой по цене без значения и по приоритету
    """
    category = f"test-{uuid4()}"
    payloads = {
        "cheap": {"price": "10", "currency": "RUB", "priority": "low"},
        "expensive": {"price": "999.99", "currency": "RUB", "priority": "high"},
        "none": {"priority": "medium"},
    }
    ids = []
    try:
        for title, payload in payloads.items():
            response = await client.post(
                "/wishlist/items", json={"title": title, "category": category, **payload}
            )
            ids.append(response.json()["id"])
        params = {"category": category, "sort_by": sort_by, "direction": direction, "limit": 1}
        titles = []
        cursor = None
        while True:
            page = (
                await client.get(
                    "/wishlist/items", params={**params, **({"cursor": cursor} if cursor else {})}
                )
            ).json()
            titles.extend(item["title"] for item in page["items"])
            if (cursor := page["next_cursor"]) is None:
                break
        assert titles == expected
        broken = await client.get("/wishlist/items", params={"cursor": "broken!"})
        assert broken.status_code == 400
        filtered = await client.get(
            "/wishlist/items", params={"category": category, "priority": ["low", "high"]}
        )
        assert {item["title"] for item in filtered.json()["items"]} == {"cheap", "expensive"}
    finally:
        await client.post("/wishlist/items/bulk-delete", json=ids)
