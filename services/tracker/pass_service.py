"""
Повторное прохождение позиции: перечитать, пересмотреть, переиграть
"""

from collections.abc import Callable
from datetime import date
from uuid import UUID

from services.common.db.transactions import Transactions
from services.common.db.unit_of_work import UnitOfWork
from services.tracker.contracts import Items, Passes, PassStores
from services.tracker.enums import FINISHED_STATUSES, TrackStatus
from services.tracker.schema.item import PassFields, PassSlot, UpdateItem
from services.tracker.service import ItemNotFoundError


class ItemNotFinishedError(ValueError):
    """
    Начать заново можно только завершённое или брошенное
    """

    def __str__(self) -> str:
        """
        Текст ответа API
        """
        return "Начать заново можно только завершённое или брошенное"


class PassService[Session]:
    """
    Начинает позицию заново, сохраняя прошлый раз в истории целиком

    Записи истории не удаляются: прошлое не теряется, а номер раза в ключе заготовки
    поста остаётся стабильным.
    """

    def __init__(
        self,
        engine: Transactions[Session],
        items_factory: Callable[[Session], Items],
        passes_factory: Callable[[Session], Passes],
        today: Callable[[], date] = date.today,
    ) -> None:
        """
        Сохранить движок, фабрики хранилищ позиций и прохождений и источник даты
        """
        self._stores = UnitOfWork(
            engine, lambda session: PassStores(items_factory(session), passes_factory(session))
        )
        self._today = today

    async def restart(self, item_id: UUID) -> UUID:
        """
        Сохранить прошлый раз в истории и вернуть позицию в процесс; вернуть UUID записи

        В историю уходят все поля прошлого раза из PassFields, включая ссылки на запись
        дневника и заготовку поста: ничего не теряется. У позиции сбрасываются даты,
        прогресс, мысли и обе ссылки — новое завершение получит свою запись дневника
        и свою заготовку. Оценка остаётся до новой, чтобы позиция не выпадала из топа
        авторов. Позиция блокируется: двойной клик не создаст две записи истории,
        второй вызов увидит статус «в процессе» и получит ItemNotFinishedError.
        """
        async with self._stores() as stores:
            item = await stores.items.lock(item_id)
            if item is None:
                raise ItemNotFoundError(item_id)
            if item.status not in FINISHED_STATUSES:
                raise ItemNotFinishedError(item_id)
            past = {field: getattr(item, field) for field in PassFields.model_fields}
            record = await stores.passes.create(PassSlot(item_id=item_id, **past))
            await stores.items.update(
                item_id,
                UpdateItem(
                    status=TrackStatus.IN_PROGRESS,
                    started_at=self._today(),
                    finished_at=None,
                    season=None,
                    progress=None,
                    comment=None,
                ),
            )
            await stores.items.set_diary_entry(item_id, None)
            await stores.items.set_publication(item_id, None)
            return record.id_
