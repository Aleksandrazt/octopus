"""
Личный музей в боте: работа дня, другая работа, карточка работы и развеска по залам
"""

from collections.abc import Callable, Mapping
from datetime import date
from typing import Any, Final

from services.telegram.contracts import Chat, Messenger, Museum, Photo, SectionUnavailableError
from services.telegram.museum_views import (
    artwork_buttons,
    artwork_caption,
    empty_reply,
    halls_reply,
    hung_reply,
    text_card,
)

NO_MUSEUM: Final = "Музей не подключён к боту"
WORK_GONE: Final = "Работы больше нет в музее"
HALL_GONE: Final = "Зала или работы больше нет"


class MuseumScreens:
    """
    Показывает работы музея картинкой с подписью и кнопками и вешает их в залы
    """

    def __init__(
        self,
        messenger: Messenger,
        museum: Museum | None,
        today: Callable[[], date],
        can_add: bool,
    ) -> None:
        """
        Запомнить отправку, музей, сегодняшнюю дату и можно ли добавлять работы из бота
        """
        self._messenger = messenger
        self._museum = museum
        self._today = today
        self._can_add = can_add

    async def daily(self, token: str, chat_id: int) -> None:
        """
        Прислать работу дня; без работ с изображениями — подсказку, как добавить
        """
        work = await self._require().daily(self._today())
        await self._show(token, chat_id, work)

    async def another(self, token: str, chat_id: int, exclude: str) -> None:
        """
        Прислать случайную работу, по возможности не ту, что под кнопкой
        """
        await self._show(token, chat_id, await self._require().random(exclude))

    async def open(self, token: str, chat_id: int, work_id: str) -> str | None:
        """
        Прислать карточку работы; если её нет — короткий ответ
        """
        work = await self._require().work(work_id)
        if work is None:
            return WORK_GONE
        await self._show(token, chat_id, work)
        return None

    async def halls(self, token: str, chat_id: int, work_id: str) -> str | None:
        """
        Прислать залы кнопками, чтобы повесить в один из них работу
        """
        museum = self._require()
        work = await museum.work(work_id)
        if work is None:
            return WORK_GONE
        await self._messenger.send(token, chat_id, halls_reply(work, await museum.halls()))
        return None

    async def hang(self, token: str, chat: Chat, work_id: str, hall_id: str) -> str:
        """
        Повесить работу в зал и заменить выбор зала итогом
        """
        museum = self._require()
        work = await museum.work(work_id)
        hall = next((hall for hall in await museum.halls() if hall.place_id == hall_id), None)
        if work is None or hall is None or not await museum.hang(hall_id, work_id):
            return HALL_GONE
        await self._messenger.edit(token, chat, hung_reply(work, hall.title))
        return f"Повешено в зал «{hall.title}»"

    async def _show(self, token: str, chat_id: int, work: Mapping[str, Any] | None) -> None:
        """
        Работа картинкой-обложкой с подписью и кнопками; без изображения — текстом
        """
        if work is None:
            await self._messenger.send(token, chat_id, empty_reply(self._can_add))
            return
        images = sorted(work.get("images") or (), key=lambda image: image.get("position", 0))
        if not images:
            await self._messenger.send(token, chat_id, text_card(work, self._can_add))
            return
        content, content_type = await self._require().image(str(images[0]["id_"]))
        photo = Photo(
            content,
            content_type,
            artwork_caption(work),
            artwork_buttons(work, self._can_add),
        )
        await self._messenger.send_photos(token, chat_id, [photo])

    def _require(self) -> Museum:
        """
        Музей или понятный отказ, если его адрес не настроен
        """
        if self._museum is None:
            raise SectionUnavailableError(NO_MUSEUM)
        return self._museum
