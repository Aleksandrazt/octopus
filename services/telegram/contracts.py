"""
Ошибки, значения и контракты, нужные боту Telegram
"""

from collections.abc import AsyncIterator, Mapping, Sequence
from contextlib import AbstractAsyncContextManager
from dataclasses import dataclass, field
from datetime import date, time
from enum import StrEnum
from typing import IO, Any, Final, Protocol

from services.common.errors import (
    IntegrationError,
    IntegrationNotConfigured,
    IntegrationRejected,
    IntegrationTimeout,
    IntegrationUnavailable,
)
from services.telegram.callbacks import Action
from services.telegram.journal import EventKind
from services.telegram.models import (
    Artwork,
    CareDay,
    DayPlan,
    DiaryEntry,
    Moodboard,
    MoodboardOverview,
    Note,
    Prescription,
    Publication,
    Purchase,
    Recipe,
    TrackerItem,
)
from services.telegram.watch_links import WatchLink

NOT_CONFIGURED_CODE: Final = "telegram_not_configured"


class TelegramError(IntegrationError):
    """
    Ошибка Bot API: Telegram недоступен или отказал в запросе
    """


class TelegramUnavailable(TelegramError, IntegrationUnavailable):
    """
    Telegram не ответил: нет связи с Bot API
    """


class TelegramTimeout(TelegramError, IntegrationTimeout):
    """
    Telegram не ответил вовремя
    """


class TelegramRejected(TelegramError, IntegrationRejected):
    """
    Telegram отказал в запросе или вернул непонятный ответ
    """


class BotNotConfiguredError(IntegrationNotConfigured):
    """
    В Credentials нет токена бота или списка допущенных пользователей
    """

    def __init__(self, message: str) -> None:
        """
        Ошибка настройки, которую пользователь исправляет сам
        """
        super().__init__(message, NOT_CONFIGURED_CODE)


class SectionUnavailableError(IntegrationError):
    """
    Раздел приложения (план дня, трекер) не ответил боту
    """


class FileTooLargeError(IntegrationError):
    """
    Файл больше, чем Telegram разрешает отправить боту
    """


@dataclass(frozen=True, slots=True)
class BotSettings:
    """
    Токен бота и пользователи Telegram, которым бот отвечает
    """

    token: str = field(repr=False)
    allowed_users: frozenset[int]
    # Адрес сервиса просмотра, как его открывает телефон; пусто — большие файлы не отдаются
    watch_url: str = ""


@dataclass(frozen=True, slots=True)
class Button:
    """
    Кнопка под сообщением: текст и данные, которые Telegram вернёт при нажатии
    """

    text: str
    data: str


@dataclass(frozen=True, slots=True)
class Reply:
    """
    Сообщение бота: текст в разметке HTML и ряды кнопок под ним

    menu — постоянные кнопки под полем ввода вместо кнопок под сообщением: Telegram
    принимает у сообщения только один вид клавиатуры.
    """

    text: str
    buttons: Sequence[Sequence[Button]] = ()
    menu: Sequence[Sequence[str]] = ()


@dataclass(frozen=True, slots=True)
class Photo:
    """
    Картинка для отправки: содержимое, тип, подпись и кнопки под одиночной картинкой
    """

    content: bytes = field(repr=False)
    content_type: str
    caption: str | None = None
    buttons: Sequence[Sequence[Button]] = ()


@dataclass(frozen=True, slots=True)
class AudioInfo:
    """
    Что проигрыватель Telegram показывает у аудио: название, исполнитель и длительность
    """

    title: str
    performer: str
    duration: int | None = None


@dataclass(frozen=True, slots=True)
class Upload:
    """
    Файл для отправки документом, видео или аудио; содержимое уже лежит во временном файле

    buttons — кнопки под сообщением с файлом.
    """

    file: IO[bytes] = field(repr=False)
    file_name: str
    content_type: str
    video: bool = False
    caption: str | None = None
    audio: AudioInfo | None = None
    buttons: Sequence[Sequence[Button]] = ()


@dataclass(frozen=True, slots=True)
class Chat:
    """
    Куда отвечать: личный чат пользователя и, для нажатия кнопки, сообщение с ней
    """

    chat_id: int
    message_id: int | None = None


@dataclass(frozen=True, slots=True)
class Incoming:
    """
    Входящее событие от пользователя: текст сообщения или данные нажатой кнопки
    """

    update_id: int
    user_id: int | None
    chat_id: int | None
    private: bool
    text: str | None = None
    # Голосовое, аудио или кружок: бот текст из них не получает
    voice: bool = False
    # Самый крупный размер присланного фото или видео и подпись к нему
    photo: str | None = None
    video: str | None = None
    caption: str | None = None
    # Размер файла в байтах, если Telegram его сообщил
    file_size: int | None = None
    # Общий id сообщений одного альбома: Telegram присылает их по одному
    media_group: str | None = None
    callback_id: str | None = None
    callback_data: str | None = None
    message_id: int | None = None

    @property
    def chat(self) -> Chat:
        """
        Чат и сообщение, к которому относится событие
        """
        return Chat(self.chat_id or 0, self.message_id)


class Journal(Protocol):
    """
    Куда бот записывает, что с ним происходило
    """

    def record(self, kind: EventKind, text: str) -> None:
        """
        Записать событие без секретов
        """
        ...


class BotSettingsSource(Protocol):
    """
    Откуда берутся токен и допущенные пользователи
    """

    async def load(self) -> BotSettings | None:
        """
        Настройки бота или None, если бот не настроен
        """
        ...


class Messenger(Protocol):
    """
    Отправка сообщений, картинок и файлов в чат Telegram
    """

    async def send(self, token: str, chat_id: int, reply: Reply) -> None:
        """
        Отправить сообщение с кнопками
        """
        ...

    async def edit(self, token: str, chat: Chat, reply: Reply) -> None:
        """
        Заменить текст и кнопки сообщения
        """
        ...

    async def answer_callback(self, token: str, callback_id: str, text: str | None) -> None:
        """
        Подтвердить нажатие кнопки, при необходимости коротким всплывающим текстом
        """
        ...

    async def send_photos(self, token: str, chat_id: int, photos: Sequence[Photo]) -> None:
        """
        Отправить одну картинку или альбом
        """
        ...

    async def send_file(self, token: str, chat_id: int, upload: Upload) -> None:
        """
        Отправить файл документом, видео или аудио
        """
        ...

    async def download(self, token: str, file_id: str) -> tuple[bytes, str]:
        """
        Содержимое присланного пользователем файла и его тип
        """
        ...


class Updates(Protocol):
    """
    Получение входящих событий длинным опросом
    """

    async def updates(self, token: str, offset: int | None) -> list[Incoming]:
        """
        События после offset; ждёт новых до таймаута опроса
        """
        ...

    async def confirm(self, token: str, offset: int) -> None:
        """
        Подтвердить события до offset, не ожидая новых
        """
        ...


class Planner(Protocol):
    """
    План дня глазами бота
    """

    async def day(self, day: date, tz: str) -> DayPlan:
        """
        Собранный день: дела и события календаря
        """
        ...

    async def set_done(self, item_id: str, done: bool) -> bool:
        """
        Отметить дело сделанным или вернуть; False, если дела нет
        """
        ...

    async def add_item(
        self,
        day: date,
        title: str,
        notes: str | None = None,
        source: str = "manual",
        source_ref: str | None = None,
    ) -> str:
        """
        Добавить дело на день и вернуть его id; source и source_ref — откуда оно взято
        """
        ...

    async def delete_item(self, item_id: str) -> bool:
        """
        Удалить дело; False, если его нет
        """
        ...


class Tracker(Protocol):
    """
    Трекер глазами бота
    """

    async def in_progress(self) -> list[TrackerItem]:
        """
        Что сейчас читаю, смотрю и играю
        """
        ...

    async def item(self, item_id: str) -> TrackerItem | None:
        """
        Позиция с кадрами, файлами и цитатами или None, если её нет
        """
        ...

    async def set_progress(self, item_id: str, progress: int) -> bool:
        """
        Записать, на какой серии или странице остановилась; False, если позиции нет
        """
        ...

    async def mark_listened(self, media_id: str) -> bool:
        """
        Поставить закладку аудиокниги на файл; False, если файла нет
        """
        ...

    async def add(self, fields: Mapping[str, Any]) -> str:
        """
        Добавить позицию и вернуть её id
        """
        ...

    async def update(self, item_id: str, fields: Mapping[str, Any]) -> bool:
        """
        Изменить поля позиции; False, если позиции нет
        """
        ...

    async def add_quote(self, item_id: str, text: str) -> bool:
        """
        Добавить цитату в конец позиции; False, если позиции нет
        """
        ...

    async def add_image(
        self, item_id: str, content: bytes, content_type: str, caption: str | None
    ) -> bool:
        """
        Прикрепить кадр в конец позиции; False, если позиции нет
        """
        ...

    async def delete(self, item_id: str) -> bool:
        """
        Удалить позицию; False, если её нет
        """
        ...

    async def image(self, image_id: str) -> tuple[bytes, str]:
        """
        Содержимое кадра и его тип
        """
        ...

    def media(self, media_id: str, stream: bool) -> AbstractAsyncContextManager["Download"]:
        """
        Поток содержимого файла позиции: перепакованное видео или исходный файл
        """
        ...


@dataclass(frozen=True, slots=True)
class Download:
    """
    Открытый поток файла: тип содержимого и куски байтов
    """

    content_type: str
    chunks: AsyncIterator[bytes] = field(repr=False)


class WatchLinkIssuer(Protocol):
    """
    Выдача подписанных ссылок на просмотр файлов, которые не пролезают в Telegram
    """

    def issue(
        self, base_url: str, media_id: str, title: str, video: bool, audio: bool = False
    ) -> WatchLink:
        """
        Ссылка на страницу просмотра со сроком действия
        """
        ...


class Notes(Protocol):
    """
    Заметки глазами бота
    """

    async def create(self, body: str, tags: Sequence[str], kind: str = "note") -> str:
        """
        Сохранить текст во «Входящие» заметкой, идеей или целью и вернуть id записи
        """
        ...

    async def delete(self, note_id: str) -> bool:
        """
        Удалить запись; False, если её нет
        """
        ...

    async def note(self, note_id: str) -> Note | None:
        """
        Запись с шагами или None, если её нет
        """
        ...

    async def update(self, note_id: str, fields: Mapping[str, Any]) -> bool:
        """
        Изменить поля записи; False, если записи нет
        """
        ...

    async def recent(self, limit: int) -> list[Note]:
        """
        Последние изменённые записи без архива
        """
        ...

    async def search(self, text: str, limit: int) -> list[Note]:
        """
        Найденные записи
        """
        ...

    async def goals(self, limit: int) -> list[Note]:
        """
        Активные цели
        """
        ...

    async def draft_post(self, note_id: str) -> bool:
        """
        Создать заготовку поста из записи; False, если записи нет
        """
        ...


class Wishlist(Protocol):
    """
    Планируемые покупки глазами бота
    """

    async def add(self, title: str, description: str | None) -> str:
        """
        Добавить покупку и вернуть её id
        """
        ...

    async def planned(self, limit: int) -> list[Purchase]:
        """
        Планируемые покупки, сначала новые
        """
        ...

    async def item(self, item_id: str) -> Purchase | None:
        """
        Покупка или None, если её нет
        """
        ...

    async def delete(self, item_id: str) -> bool:
        """
        Удалить покупку; False, если её нет
        """
        ...


class Diary(Protocol):
    """
    Дневник глазами бота
    """

    async def add(self, day: date, text: str) -> str:
        """
        Добавить запись за день и вернуть её id
        """
        ...

    async def recent(self, limit: int) -> list[DiaryEntry]:
        """
        Последние записи, сначала новые
        """
        ...

    async def attach(
        self, entry_id: str, content: bytes, content_type: str, caption: str | None
    ) -> bool:
        """
        Прикрепить фото или видео в конец записи; False, если записи нет
        """
        ...

    async def entry(self, entry_id: str) -> DiaryEntry | None:
        """
        Запись или None, если её нет
        """
        ...

    async def delete(self, entry_id: str) -> bool:
        """
        Удалить запись; False, если её нет
        """
        ...


@dataclass(frozen=True, slots=True)
class Place:
    """
    Место внутри раздела, которое выбирают кнопкой, например раздел планов развития
    """

    place_id: str
    title: str
    # Внутри есть свои места: кнопка открывает их, а не выбирает это
    nested: bool = False


class Roadmap(Protocol):
    """
    Планы «Осьминога» и других проектов глазами бота
    """

    async def places(self, parent: str | None = None) -> list[Place]:
        """
        Проекты и сервисы, в планы которых можно добавить пункт, или части проекта parent
        """
        ...

    async def add(self, place_id: str, text: str, kind: str = "plan") -> str:
        """
        Добавить пункт плана или баг (kind="bug") в конец списка места и вернуть его id
        """
        ...

    async def item_text(self, item_id: str) -> str | None:
        """
        Текст пункта или None, если его нет
        """
        ...

    async def delete(self, item_id: str) -> bool:
        """
        Удалить пункт; False, если его нет
        """
        ...


class PlanAdded(StrEnum):
    """
    Чем кончилось добавление пункта в план публикации
    """

    ADDED = "added"
    GONE = "gone"
    FULL = "full"


class Publications(Protocol):
    """
    Публикации глазами бота: заготовки, картинки, цитаты и пункты плана
    """

    async def recent(self, limit: int) -> list[Publication]:
        """
        Заготовки и публикации в работе, недавно изменённые первыми
        """
        ...

    async def add_illustration(
        self, publication_id: str, content: bytes, content_type: str, caption: str | None
    ) -> bool:
        """
        Добавить картинку в конец альбома публикации; False, если публикации нет
        """
        ...

    async def add_quote(self, publication_id: str, text: str, source: str | None) -> bool:
        """
        Добавить цитату в конец списка публикации; False, если публикации нет
        """
        ...

    async def add_plan_point(self, publication_id: str, text: str) -> PlanAdded:
        """
        Дописать пункт в конец плана публикации
        """
        ...

    async def create(self, title: str, text: str) -> str:
        """
        Создать заготовку поста с заголовком и текстом в HTML и вернуть её id
        """
        ...

    async def publication(self, publication_id: str) -> Publication | None:
        """
        Публикация или None, если её нет
        """
        ...

    async def delete(self, publication_id: str) -> bool:
        """
        Удалить заготовку; False, если её уже нет
        """
        ...


class Museum(Protocol):
    """
    Личный музей глазами бота
    """

    async def daily(self, day: date) -> Artwork | None:
        """
        Работа дня с изображением или None, если таких работ нет
        """
        ...

    async def random(self, exclude: str | None) -> Artwork | None:
        """
        Случайная работа с изображением, по возможности не exclude
        """
        ...

    async def work(self, work_id: str) -> Artwork | None:
        """
        Работа с изображениями и залами или None, если её нет
        """
        ...

    async def create(self, fields: Mapping[str, Any]) -> str:
        """
        Добавить работу и вернуть её id
        """
        ...

    async def add_image(self, work_id: str, content: bytes, content_type: str) -> bool:
        """
        Добавить изображение в конец работы; False, если работы нет
        """
        ...

    async def image(self, image_id: str) -> tuple[bytes, str]:
        """
        Содержимое изображения и его тип
        """
        ...

    async def halls(self) -> list[Place]:
        """
        Залы по порядку
        """
        ...

    async def hang(self, hall_id: str, work_id: str) -> bool:
        """
        Повесить работу в конец зала; False, если зала или работы нет
        """
        ...

    async def delete(self, work_id: str) -> bool:
        """
        Удалить работу; False, если её нет
        """
        ...


@dataclass(frozen=True, slots=True)
class AddedMoodboard:
    """
    Новый мудборд или уже имеющийся с такой же картинкой
    """

    board_id: str
    duplicate: bool = False


class Moodboards(Protocol):
    """
    Мудборды глазами бота; folder_id None — мудборды без папки
    """

    async def overview(self) -> MoodboardOverview:
        """
        Папки по порядку и число мудбордов без папки
        """
        ...

    async def boards(self, folder_id: str | None, skip: int, limit: int) -> list[Moodboard]:
        """
        Мудборды папки по порядку, начиная с номера skip
        """
        ...

    async def image(self, board_id: str) -> tuple[bytes, str]:
        """
        Картинка мудборда и её тип
        """
        ...

    async def add(
        self, title: str, notes: str, folder_id: str | None, content: bytes, content_type: str
    ) -> AddedMoodboard | None:
        """
        Добавить мудборд в конец папки; None, если папки нет
        """
        ...

    async def delete(self, board_id: str) -> bool:
        """
        Удалить мудборд; False, если его нет
        """
        ...


class Care(Protocol):
    """
    Здоровье и уход глазами бота
    """

    async def day(self, day: date) -> CareDay:
        """
        Уход за кожей утром и вечером и приёмы лекарств с отметками
        """
        ...

    async def mark(self, medicine_id: str, day: date, dose_time: time, taken: bool) -> bool:
        """
        Отметить приём или снять отметку; False, если лекарства или приёма больше нет
        """
        ...

    async def recipes(self) -> list[Place]:
        """
        Рецепты по алфавиту
        """
        ...

    async def recipe(self, recipe_id: str) -> Recipe | None:
        """
        Рецепт с продуктами и шагами или None, если его нет
        """
        ...

    async def prescriptions(self, limit: int) -> list[Prescription]:
        """
        Последние назначения врача, свежие сверху
        """
        ...

    async def prescription(self, prescription_id: str) -> Prescription | None:
        """
        Назначение с фотографиями или None, если его нет
        """
        ...

    async def add_prescription(self, fields: Mapping[str, Any]) -> str:
        """
        Добавить назначение и вернуть его id
        """
        ...

    async def add_prescription_image(
        self, prescription_id: str, content: bytes, content_type: str
    ) -> bool:
        """
        Добавить фотографию в конец назначения; False, если назначения нет
        """
        ...

    async def prescription_image(self, image_id: str) -> tuple[bytes, str]:
        """
        Содержимое фотографии и её тип
        """
        ...

    async def delete_prescription(self, prescription_id: str) -> bool:
        """
        Удалить назначение вместе с фотографиями; False, если его нет
        """
        ...


@dataclass(frozen=True, slots=True)
class Saved:
    """
    Запись, положенная в раздел: её id там и название для ответа
    """

    record_id: str
    title: str
    # Что ещё нужно разделу, чтобы найти запись для «Не туда», например день дела
    context: tuple[str, ...] = ()


class DestinationHandler(Protocol):
    """
    Раздел, куда бот кладёт быструю запись, и чтение и удаление записи для «Не туда»
    """

    # Подпись кнопки выбора раздела, например «🎬 Фильм»
    label: str
    # Куда положено, для ответа: «в трекер, «Хочу»»
    target: str
    # Место внутри раздела выбирается кнопкой, например раздел планов развития
    needs_place: bool
    # Кнопка, которая открывает положенную запись в боте; None — открыть нельзя
    open_action: Action | None

    async def places(self, parent: str | None = None) -> Sequence[Place]:
        """
        Места внутри раздела или места parent на выбор; у раздела без выбора места — пусто
        """
        ...

    async def save(self, text: str, place_id: str | None = None) -> Saved:
        """
        Положить текст в раздел, при необходимости в выбранное место
        """
        ...

    async def text_of(self, record_id: str, context: Sequence[str] = ()) -> str | None:
        """
        Текст записи, как его можно продиктовать заново; None, если записи уже нет
        """
        ...

    async def remove(self, record_id: str) -> bool:
        """
        Удалить запись из раздела; False, если её уже нет
        """
        ...
