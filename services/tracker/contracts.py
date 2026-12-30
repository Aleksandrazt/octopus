"""
Контракты хранения и внешних инструментов, нужные сценариям Tracker
"""

from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass
from datetime import date, datetime
from pathlib import Path
from typing import Any, Protocol
from uuid import UUID

from services.common.crud import CrudStore
from services.common.diary.delivery import DiaryNote, RememberEntry
from services.common.files import StoredContent
from services.common.publications.contracts import PublicationMaterials
from services.tracker.enums import MediaKind, PlaybackState, TitleKind, TrackStatus
from services.tracker.episodes import EpisodeNumber
from services.tracker.playback import PlaybackPlan
from services.tracker.schema.item import (
    CreateItem,
    ImageSlot,
    ImportedItem,
    ItemFilter,
    NoteBody,
    NoteSlot,
    PassSlot,
    QuoteSlot,
    UpdateImage,
    UpdateItem,
    UpdatePass,
    UpdateQuote,
)
from services.tracker.schema.media import MediaSlot, ProbedVideo, UpdateMedia
from services.tracker.top_creators import CreatorStats


class ImageData(Protocol):
    """
    Метаданные изображения независимо от способа хранения
    """

    id_: UUID
    item_id: UUID
    content_type: str
    size: int
    caption: str | None
    position: int
    sha256: str | None
    created_at: datetime


class MediaData(Protocol):
    """
    Файл позиции независимо от способа хранения
    """

    id_: UUID
    item_id: UUID
    kind: MediaKind
    content_type: str
    size: int
    sha256: str
    file_name: str
    title: str | None
    season: int | None
    episode: int | None
    part: int | None
    listened_at: datetime | None
    duration: float | None
    probe: dict[str, Any] | None
    main_audio: int | None
    default_subtitle: int | None
    playback: PlaybackState
    playback_file: bool
    playback_error: str | None
    revision: int
    created_at: datetime


class QuoteData(Protocol):
    """
    Цитата позиции независимо от способа хранения
    """

    id_: UUID
    item_id: UUID
    text: str
    source: str | None
    diary_entry_id: UUID | None
    position: int
    created_at: datetime


class NoteData(Protocol):
    """
    Заметка к позиции независимо от способа хранения
    """

    id_: UUID
    item_id: UUID
    text: str
    created_at: datetime


class PassData(Protocol):
    """
    Прошлое прохождение позиции со всеми полями того раза независимо от способа хранения
    """

    id_: UUID
    item_id: UUID
    status: TrackStatus
    rating: int | None
    comment: str | None
    started_at: date | None
    finished_at: date | None
    season: int | None
    progress: int | None
    progress_total: int | None
    platform: str | None
    url: str | None
    recommended_by: str | None
    diary_entry_id: UUID | None
    publication_id: UUID | None
    created_at: datetime


class ItemData(Protocol):
    """
    Поля позиции независимо от способа хранения
    """

    id_: UUID
    kind: TitleKind
    title: str
    status: TrackStatus
    rating: int | None
    creator: str | None
    year: int | None
    genres: Sequence[str]
    platform: str | None
    season: int | None
    progress: int | None
    progress_total: int | None
    comment: str | None
    url: str | None
    recommended_by: str | None
    started_at: date | None
    finished_at: date | None
    diary_entry_id: UUID | None
    publication_id: UUID | None
    images: Sequence[ImageData]
    media: Sequence[MediaData]
    quotes: Sequence[QuoteData]
    notes: Sequence[NoteData]
    passes: Sequence[PassData]
    created_at: datetime
    updated_at: datetime


class Items(CrudStore[ItemData, CreateItem, UpdateItem, ItemFilter], Protocol):
    """
    Операции хранения позиций
    """

    async def lock(self, item_id: UUID) -> ItemData | None:
        """
        Читает позицию и блокирует её до конца транзакции
        """
        ...

    async def import_many(self, records: Sequence[ImportedItem]) -> int:
        """
        Добавляет позиции, ключей которых ещё нет, и возвращает их число
        """
        ...

    async def creator_stats(self, kinds: Collection[TitleKind] | None) -> Sequence[CreatorStats]:
        """
        Возвращает авторов с числом оценённых работ и средней оценкой
        """
        ...

    async def creators(self, kinds: Collection[TitleKind] | None) -> Sequence[str]:
        """
        Возвращает всех авторов позиций, частые первыми
        """
        ...

    async def set_diary_entry(self, item_id: UUID, entry_id: UUID | None) -> None:
        """
        Запоминает запись дневника о завершении позиции
        """
        ...

    async def diary_entries(self) -> list[UUID]:
        """
        Возвращает записи дневника, на которые ссылаются позиции и их прошлые разы
        """
        ...

    async def forget_diary_entries(self, entry_ids: Collection[UUID]) -> int:
        """
        Убирает ссылки на удалённые записи дневника у позиций и прошлых разов, возвращает их число
        """
        ...

    async def set_publication(self, item_id: UUID, publication_id: UUID | None) -> None:
        """
        Запоминает заготовку поста о позиции
        """
        ...

    async def publications(self) -> list[UUID]:
        """
        Возвращает заготовки постов, на которые ссылаются позиции и их прошлые разы
        """
        ...

    async def publication_kinds(self) -> dict[UUID, TitleKind]:
        """
        Возвращает виды позиций по заготовкам постов о них и об их прошлых разах
        """
        ...

    async def forget_publications(self, publication_ids: Collection[UUID]) -> int:
        """
        Убирает ссылки на удалённые заготовки у позиций и прошлых разов, возвращает их число
        """
        ...


class Images(Protocol):
    """
    Операции хранения изображений позиций
    """

    async def create(self, record: ImageSlot) -> ImageData:
        """
        Сохраняет метаданные изображения
        """
        ...

    async def get(self, record_id: UUID) -> ImageData | None:
        """
        Читает изображение
        """
        ...

    async def update(self, record_id: UUID, record: UpdateImage) -> ImageData | None:
        """
        Меняет подпись или место изображения
        """
        ...

    async def delete_many(self, record_ids: Sequence[UUID]) -> int:
        """
        Удаляет изображения и возвращает их число
        """
        ...

    async def next_position(self, item_id: UUID) -> int:
        """
        Возвращает место для нового изображения в конце позиции
        """
        ...

    async def ids_for_items(self, item_ids: Sequence[UUID]) -> list[UUID]:
        """
        Возвращает изображения позиций
        """
        ...

    async def same_in_item(self, item_id: UUID, sha256: str) -> UUID | None:
        """
        Возвращает изображение позиции с таким же хешем файла
        """
        ...

    async def without_sha256(self) -> list[UUID]:
        """
        Возвращает изображения, у которых хеш файла ещё не посчитан
        """
        ...

    async def set_sha256(self, record_id: UUID, sha256: str) -> None:
        """
        Сохраняет хеш файла изображения
        """
        ...


class MediaStore(Protocol):
    """
    Операции хранения файлов позиций
    """

    async def create(self, record: MediaSlot) -> MediaData:
        """
        Сохраняет метаданные файла
        """
        ...

    async def get(self, record_id: UUID) -> MediaData | None:
        """
        Читает файл
        """
        ...

    async def update(self, record_id: UUID, record: UpdateMedia) -> MediaData | None:
        """
        Меняет название, номер или выбор дорожек файла
        """
        ...

    async def delete_many(self, record_ids: Sequence[UUID]) -> int:
        """
        Удаляет файлы и возвращает их число
        """
        ...

    async def for_items(self, item_ids: Sequence[UUID]) -> list[MediaData]:
        """
        Возвращает файлы позиций
        """
        ...

    async def same_in_item(self, item_id: UUID, sha256: str) -> MediaData | None:
        """
        Возвращает файл позиции с таким же хешем
        """
        ...

    async def last_episode(self, item_id: UUID, season: int | None) -> EpisodeNumber | None:
        """
        Возвращает последнюю по порядку серию позиции или указанного сезона
        """
        ...

    async def mark_listened(self, record_id: UUID) -> None:
        """
        Отмечает файл последним прослушанным
        """
        ...

    async def request_preparation(self, record_id: UUID) -> MediaData | None:
        """
        Ставит видео в очередь подготовки к просмотру
        """
        ...

    async def next_to_prepare(self) -> MediaData | None:
        """
        Возвращает видео, которое дольше всех ждёт подготовки
        """
        ...

    async def finish_preparation(
        self, record_id: UUID, revision: int, playback_file: bool, error: str | None
    ) -> bool:
        """
        Отмечает итог подготовки, если с её начала выбор дорожек не менялся
        """
        ...


class VideoTools(Protocol):
    """
    Чтение дорожек видео и подготовка его к просмотру в браузере
    """

    async def probe(self, source: Path) -> ProbedVideo:
        """
        Описывает видеопоток, звуковые дорожки и субтитры файла
        """
        ...

    async def extract_subtitle(self, source: Path, stream: int, target: Path) -> None:
        """
        Сохраняет дорожку субтитров в WebVTT
        """
        ...

    async def remux(self, source: Path, plan: PlaybackPlan, target: Path) -> None:
        """
        Перепаковывает видео в MP4 с выбранной звуковой дорожкой
        """
        ...


class Quotes(Protocol):
    """
    Операции хранения цитат позиций
    """

    async def create(self, record: QuoteSlot) -> QuoteData:
        """
        Сохраняет цитату
        """
        ...

    async def get(self, record_id: UUID) -> QuoteData | None:
        """
        Читает цитату
        """
        ...

    async def update(self, record_id: UUID, record: UpdateQuote) -> QuoteData | None:
        """
        Меняет текст, источник или место цитаты
        """
        ...

    async def delete_many(self, record_ids: Sequence[UUID]) -> int:
        """
        Удаляет цитаты и возвращает их число
        """
        ...

    async def next_position(self, item_id: UUID) -> int:
        """
        Возвращает место для новой цитаты в конце позиции
        """
        ...

    async def set_diary_entry(self, quote_id: UUID, entry_id: UUID | None) -> None:
        """
        Запоминает запись дневника с цитатой
        """
        ...

    async def diary_entries(self) -> list[UUID]:
        """
        Возвращает записи дневника, на которые ссылаются цитаты
        """
        ...

    async def forget_diary_entries(self, entry_ids: Collection[UUID]) -> int:
        """
        Убирает ссылки на удалённые записи дневника и возвращает число цитат
        """
        ...


@dataclass(frozen=True, slots=True)
class QuoteStores:
    """
    Хранилища позиций и их цитат одной транзакции
    """

    items: Items
    quotes: Quotes


class Notes(Protocol):
    """
    Операции хранения заметок к позициям
    """

    async def create(self, record: NoteSlot) -> NoteData:
        """
        Сохраняет заметку
        """
        ...

    async def update(self, record_id: UUID, record: NoteBody) -> NoteData | None:
        """
        Меняет текст заметки
        """
        ...

    async def delete_many(self, record_ids: Sequence[UUID]) -> int:
        """
        Удаляет заметки и возвращает их число
        """
        ...


@dataclass(frozen=True, slots=True)
class NoteStores:
    """
    Хранилища позиций и их заметок одной транзакции
    """

    items: Items
    notes: Notes


class Passes(Protocol):
    """
    Операции хранения прошлых прохождений позиций
    """

    async def create(self, record: PassSlot) -> PassData:
        """
        Сохраняет прохождение
        """
        ...

    async def update(self, record_id: UUID, record: UpdatePass) -> PassData | None:
        """
        Меняет мысли прошлого раза
        """
        ...


@dataclass(frozen=True, slots=True)
class PassStores:
    """
    Хранилища позиций и их прошлых прохождений одной транзакции
    """

    items: Items
    passes: Passes


@dataclass(frozen=True, slots=True)
class MaterialStores:
    """
    Хранилища позиций, цитат и прошлых прохождений одной транзакции
    """

    items: Items
    quotes: Quotes
    passes: Passes


class FileContents(Protocol):
    """
    Сохранённые файлы кадров позиций
    """

    async def content(self, key: str, content_type: str) -> StoredContent | None:
        """
        Возвращает файл с типом или None, если файла нет на диске
        """
        ...


class DiaryNotes(Protocol):
    """
    Доставка записей о позициях и цитатах в дневник
    """

    async def deliver(
        self, note: DiaryNote, entry_id: UUID | None, remember: RememberEntry
    ) -> UUID:
        """
        Создаёт или дополняет запись и возвращает её UUID; повтор запись не дублирует
        """
        ...

    async def gone(self, linked: Sequence[UUID]) -> set[UUID]:
        """
        Возвращает записи из переданных, которых в дневнике уже нет
        """
        ...


class QuoteTemplates(Protocol):
    """
    Тип записи дневника «Цитата»
    """

    async def quote_template(self) -> UUID | None:
        """
        Возвращает тип записи «Цитата» или None, если его нет
        """
        ...


class PublicationDrafts(Protocol):
    """
    Заготовки публикаций, нужные трекеру

    Отказ в картинке или цитате — IllustrationRejectedError и QuoteRejectedError,
    недоступность — PublicationsUnavailableError из контракта Publications.
    """

    async def create_draft(
        self, title: str, plan: Sequence[str], source_key: str, *, source_type: str
    ) -> UUID:
        """
        Создаёт заготовку с планом или возвращает уже созданную из того же источника
        """
        ...

    async def add_illustration(
        self, publication_id: UUID, content: StoredContent, caption: str | None, source_key: str
    ) -> None:
        """
        Добавляет картинку в альбом заготовки
        """
        ...

    async def add_quote(
        self, publication_id: UUID, text: str, source: str | None, source_key: str
    ) -> None:
        """
        Добавляет цитату в заготовку
        """
        ...

    async def existing(self, publication_ids: Sequence[UUID]) -> set[UUID]:
        """
        Возвращает те из заготовок, которые ещё есть
        """
        ...

    async def set_source_types(self, types: Mapping[UUID, str]) -> int:
        """
        Сообщает типы источников заготовок и возвращает число изменённых
        """
        ...


class PublicationSource(Protocol):
    """
    Чтение материалов публикации, нужное для переноса их в позицию

    Удалённое — PublicationNotFoundError, недоступность — PublicationsUnavailableError.
    """

    async def materials(self, publication_id: UUID) -> PublicationMaterials:
        """
        Возвращает источник, план, картинки и цитаты публикации
        """
        ...

    async def illustration_content(self, illustration_id: UUID) -> bytes:
        """
        Возвращает файл картинки
        """
        ...


class PublicationTarget(PublicationSource, Protocol):
    """
    Дополнение публикации материалами позиции

    Отказ — IllustrationRejectedError, QuoteRejectedError и PlanPointRejectedError.
    """

    async def add_illustration(
        self, publication_id: UUID, content: StoredContent, caption: str | None, source_key: str
    ) -> None:
        """
        Добавляет картинку в альбом публикации
        """
        ...

    async def add_quote(
        self, publication_id: UUID, text: str, source: str | None, source_key: str
    ) -> None:
        """
        Добавляет цитату в публикацию
        """
        ...

    async def add_plan_point(self, publication_id: UUID, text: str) -> None:
        """
        Дописывает пункт в конец плана
        """
        ...
