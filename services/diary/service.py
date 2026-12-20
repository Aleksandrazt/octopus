"""
Сценарии ведения дневника и хранения фотографий
"""

import calendar
import logging
from collections import defaultdict
from collections.abc import AsyncIterable, Callable, Collection, Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from typing import Any, Final, override
from uuid import UUID, uuid4

from pydantic import BaseModel

from services.common.crud import CrudService
from services.common.db.transactions import Transactions
from services.common.db.unit_of_work import UnitOfWork
from services.common.files import (
    ImageType,
    MediaFiles,
    StoredContent,
    StoredFile,
    UploadRules,
    VideoType,
    save_then_record,
)
from services.diary.contracts import (
    Entries,
    EntryData,
    MonthDay,
    PhotoData,
    Photos,
    TemplateData,
    Templates,
)
from services.diary.enums import MediaKind
from services.diary.schema.entry import (
    CreateEntry,
    EntryFilter,
    PhotoSlot,
    UpdateEntry,
    UpdatePhoto,
)
from services.diary.schema.template import CreateTemplate, TemplateField, UpdateTemplate
from services.diary.template_policy import TemplateRules, check_entry_values, check_title_pattern

LEAP_DAY: Final = MonthDay(2, 29)
# Запас на часовые пояса: восточнее UTC следующий по UTC день у пользователя уже наступил
ENTRY_DAY_MARGIN: Final = timedelta(days=1)
ERROR_FUTURE_ENTRY: Final = "Запись можно сделать только за сегодняшний или прошедший день"
UNSUPPORTED_MEDIA: Final = "Поддерживаются фото JPEG, PNG, GIF, WebP и видео MP4, MOV, WebM"


def media_rules(max_photo_bytes: int, max_video_bytes: int) -> UploadRules:
    """
    Правила загрузки дневника: фото и видео со своими ограничениями размера
    """
    return UploadRules(
        {**dict.fromkeys(ImageType, max_photo_bytes), **dict.fromkeys(VideoType, max_video_bytes)},
        UNSUPPORTED_MEDIA,
    )


logger = logging.getLogger(__name__)


class EntryNotFoundError(LookupError):
    """
    Запись дневника не найдена
    """


class NotAPictureError(ValueError):
    """
    Обложкой дня выбрано видео: обложкой бывает только фото
    """


class TemplateNotFoundError(LookupError):
    """
    Шаблон особой записи не найден
    """


class TemplateInUseError(Exception):
    """
    По шаблону есть записи, поэтому удалить его нельзя
    """

    def __init__(self, entries: int) -> None:
        """
        Запомнить число записей по шаблону
        """
        super().__init__(entries)
        self.entries = entries


class FutureEntryError(ValueError):
    """
    Запись на день, который ещё не наступил
    """


def latest_entry_day() -> date:
    """
    Последний день, за который можно сделать запись: сегодня по UTC с запасом на пояса
    """
    return datetime.now(UTC).date() + ENTRY_DAY_MARGIN


def check_entry_date(entry_date: date, latest: date) -> None:
    """
    Не допустить запись за день, который ещё не наступил
    """
    if entry_date > latest:
        raise FutureEntryError(ERROR_FUTURE_ENTRY)


class DuplicatePhotoError(Exception):
    """
    Такой же файл уже есть в этом дне; новый файл не сохраняется
    """

    def __init__(self, existing_id: UUID) -> None:
        """
        Запомнить уже сохранённую фотографию
        """
        super().__init__(existing_id)
        self.existing_id = existing_id


@dataclass(frozen=True, slots=True)
class PhotoUpload:
    """
    Загруженная фотография или уже имеющаяся в этом дне такая же
    """

    id: UUID
    duplicate: bool = False


@dataclass(frozen=True, slots=True)
class CalendarDayData:
    """
    День с записями: их число, число фото и видео и обложка дня
    """

    entry_date: date
    entries: int
    photos: int
    videos: int
    cover_id: UUID | None


@dataclass(frozen=True, slots=True)
class TaggedPhoto:
    """
    Фотография из поиска по тегу и дата её записи
    """

    photo: PhotoData
    entry_date: date


def anniversary_days(on: date) -> list[MonthDay]:
    """
    Дни года, которые считаются годовщиной даты

    В невисокосный год записи за 29 февраля вспоминаются 28 февраля.
    """
    days = [MonthDay(on.month, on.day)]
    if (on.month, on.day) == (2, 28) and not calendar.isleap(on.year):
        days.append(LEAP_DAY)
    return days


def calendar_days(
    entries: Sequence[EntryData], hidden_templates: Collection[UUID] = frozenset()
) -> list[CalendarDayData]:
    """
    Сгруппировать записи по датам; обложка дня — выбранное фото или первое фото дня

    Видео обложкой не бывает. Фото записей скрытых типов, например фигура из замеров,
    сами обложкой не становятся, но учитываются в числе фото дня; выбранное вручную
    фото остаётся обложкой при любом типе записи.
    """
    by_date: defaultdict[date, list[EntryData]] = defaultdict(list)
    for entry in entries:
        by_date[entry.entry_date].append(entry)
    days = []
    for entry_date, day_entries in sorted(by_date.items()):
        media = [photo for entry in day_entries for photo in entry.photos]
        photos = [photo for photo in media if MediaKind.of(photo.content_type) is MediaKind.PHOTO]
        covers = [
            photo
            for entry in day_entries
            if entry.template_id not in hidden_templates
            for photo in entry.photos
            if MediaKind.of(photo.content_type) is MediaKind.PHOTO
        ]
        chosen = next((photo for photo in photos if photo.day_cover), None)
        cover = chosen or next(iter(covers), None)
        days.append(
            CalendarDayData(
                entry_date=entry_date,
                entries=len(day_entries),
                photos=len(photos),
                videos=len(media) - len(photos),
                cover_id=None if cover is None else cover.id_,
            )
        )
    return days


def template_fields(stored: Sequence[Mapping[str, Any]]) -> list[TemplateField]:
    """
    Поля шаблона из хранилища
    """
    return [TemplateField.model_validate(field) for field in stored]


async def entry_rules(templates: Templates, template_id: UUID | None) -> TemplateRules | None:
    """
    Прочитать правила шаблона записи; у обычной записи шаблона нет
    """
    if template_id is None:
        return None
    template = await templates.get(template_id)
    if template is None:
        raise TemplateNotFoundError(template_id)
    return TemplateRules(template_fields(template.fields), template.title_pattern)


def with_title[RecordT: CreateEntry | UpdateEntry](
    record: RecordT, rules: TemplateRules | None, entry_date: date, values: Mapping[str, Any]
) -> RecordT:
    """
    Подставить заголовок из шаблона типа записи; без шаблона заголовка он остаётся введённым
    """
    if rules is None or rules.title_pattern is None:
        return record
    return record.model_copy(update={"title": rules.title(entry_date, values)})


@dataclass(frozen=True, slots=True)
class DiaryStores:
    """
    Репозитории записей, фотографий и шаблонов одной транзакции
    """

    entries: Entries
    photos: Photos
    templates: Templates


class DiaryService[Session](
    CrudService[Session, EntryData, CreateEntry, UpdateEntry, EntryFilter, Entries]
):
    """
    Управление записями дневника и согласованное хранение фотографий

    Файл сохраняется до записи метаданных и удаляется, если транзакция не прошла.
    Файлы удалённых записей стираются после подтверждения транзакции.
    """

    def __init__(
        self,
        engine: Transactions[Session],
        entries_factory: Callable[[Session], Entries],
        photos_factory: Callable[[Session], Photos],
        templates_factory: Callable[[Session], Templates],
        files: MediaFiles,
        upload_rules: UploadRules,
        latest_day: Callable[[], date] | None = None,
    ) -> None:
        """
        Сохранить движок, фабрики репозиториев, хранилище файлов, правила загрузки и
        источник последнего дня, за который можно сделать запись
        """
        super().__init__(engine, entries_factory)
        self._stores = UnitOfWork(
            engine,
            lambda session: DiaryStores(
                entries_factory(session), photos_factory(session), templates_factory(session)
            ),
        )
        self._files = files
        self._upload_rules = upload_rules
        self._latest_day = latest_day or latest_entry_day

    @override
    async def create(self, record: CreateEntry) -> UUID:
        """
        Сохранить запись, проверив дату и значения полей её шаблона и собрав заголовок по нему
        """
        check_entry_date(record.entry_date, self._latest_day())
        async with self._stores() as stores:
            rules = await entry_rules(stores.templates, record.template_id)
            check_entry_values(rules, record.values)
            record = with_title(record, rules, record.entry_date, record.values)
            return (await stores.entries.create(record)).id_

    @override
    async def update(self, record_id: UUID, record: UpdateEntry) -> bool:
        """
        Изменить запись; новый шаблон или значения проверяются вместе с прежними данными

        Значения полей, убранных из шаблона, остаются в записи, пока её не изменят.
        Если у типа записи есть шаблон заголовка, заголовок собирается заново при любой правке.
        Перенести запись на день, который ещё не наступил, нельзя. При переносе на другой
        день фото записи перестают быть обложкой: выбор относился к прежнему дню.
        """
        if isinstance(record.entry_date, date):
            check_entry_date(record.entry_date, self._latest_day())
        async with self._stores() as stores:
            entry = await stores.entries.get(record_id)
            if entry is None:
                return False
            changed = record.model_dump(
                include={"entry_date", "template_id", "values"}, exclude_unset=True
            )
            values = changed.get("values", entry.values)
            rules = await entry_rules(
                stores.templates, changed.get("template_id", entry.template_id)
            )
            if record.changes_values():
                check_entry_values(rules, values)
            record = with_title(record, rules, changed.get("entry_date", entry.entry_date), values)
            if changed.get("entry_date", entry.entry_date) != entry.entry_date:
                await stores.photos.clear_day_cover(record_id)
            return await stores.entries.update(record_id, record) is not None

    @override
    async def delete_many(self, record_ids: Sequence[UUID]) -> int:
        """
        Удалить записи вместе с метаданными и файлами их фотографий
        """
        async with self._stores() as stores:
            photo_ids = await stores.photos.ids_for_entries(record_ids)
            deleted = await stores.entries.delete_many(record_ids)
        await self._files.delete(str(photo_id) for photo_id in photo_ids)
        return deleted

    async def existing(self, ids: Sequence[UUID]) -> list[UUID]:
        """
        Вернуть UUID записей, которые ещё не удалены: по ним другие сервисы сверяют ссылки
        """
        async with self._stores() as stores:
            return await stores.entries.existing(ids)

    async def calendar(self, year: int, month: int) -> list[CalendarDayData]:
        """
        Вернуть дни месяца, в которых есть записи

        Типы, скрытые из воспоминаний, не дают и обложек дней.
        """
        last_day = calendar.monthrange(year, month)[1]
        async with self._stores() as stores:
            entries = await stores.entries.between(
                date(year, month, 1), date(year, month, last_day)
            )
            hidden = {
                template.id_
                for template in await stores.templates.all()
                if not template.show_in_memories
            }
            return calendar_days(entries, hidden)

    async def on_this_day(self, on: date) -> list[EntryData]:
        """
        Вернуть записи прошлых лет за тот же день, новые первыми
        """
        async with self._stores() as stores:
            return list(await stores.entries.on_days(anniversary_days(on), before=on))

    async def random_memories(self, limit: int) -> list[EntryData]:
        """
        Вернуть случайную подборку записей
        """
        async with self._stores() as stores:
            return list(await stores.entries.random(limit))

    async def photos_with_tag(self, tag: str, limit: int) -> list[TaggedPhoto]:
        """
        Найти фотографии с тегом
        """
        async with self._stores() as stores:
            found = await stores.photos.with_tag(tag, limit)
        return [TaggedPhoto(photo, entry_date) for photo, entry_date in found]

    async def tag_usage(self) -> list[tuple[str, int]]:
        """
        Вернуть теги фотографий с числом использований
        """
        async with self._stores() as stores:
            return list(await stores.photos.tag_usage())

    async def add_photo(
        self,
        entry_id: UUID,
        chunks: AsyncIterable[bytes],
        caption: str | None,
        tags: Sequence[str] = (),
    ) -> PhotoUpload:
        """
        Сохранить фотографию или видео в конце записи

        Если такой же файл уже есть в любой записи этого дня, новый не сохраняется,
        а возвращается имеющаяся фотография с признаком дубля.
        """
        photo_id = uuid4()

        async def record(stored: StoredFile) -> None:
            """
            Записать метаданные фотографии в конец существующей записи
            """
            async with self._stores() as stores:
                day = await stores.entries.lock_day(entry_id)
                if day is None:
                    raise EntryNotFoundError(entry_id)
                if existing := await stores.photos.same_in_day(day, stored.sha256):
                    raise DuplicatePhotoError(existing)
                slot = PhotoSlot(
                    id_=photo_id,
                    entry_id=entry_id,
                    content_type=stored.content_type,
                    size=stored.size,
                    caption=caption,
                    tags=list(tags),
                    position=await stores.photos.next_position(entry_id),
                    sha256=stored.sha256,
                )
                await stores.photos.create(slot)

        # Исключение из record удаляет только что сохранённый файл: дубль не занимает место
        try:
            await save_then_record(self._files, str(photo_id), chunks, self._upload_rules, record)
        except DuplicatePhotoError as duplicate:
            return PhotoUpload(id=duplicate.existing_id, duplicate=True)
        return PhotoUpload(id=photo_id)

    async def fill_missing_sha256(self) -> int:
        """
        Досчитать хеши файлов, загруженных до проверки дублей, и вернуть их число

        Файл, которого нет на диске, пропускается с предупреждением в журнале.
        """
        async with self._stores() as stores:
            photo_ids = await stores.photos.without_sha256()
        filled = 0
        for photo_id in photo_ids:
            try:
                digest = await self._files.sha256(str(photo_id))
            except OSError:
                logger.warning("Не удалось прочитать файл фотографии %s для хеша", photo_id)
                continue
            async with self._stores() as stores:
                await stores.photos.set_sha256(photo_id, digest)
            filled += 1
        return filled

    async def photo_content(self, photo_id: UUID) -> StoredContent | None:
        """
        Найти файл фотографии и его тип
        """
        async with self._stores() as stores:
            photo = await stores.photos.get(photo_id)
        if photo is None:
            return None
        content = await self._files.content(str(photo.id_), photo.content_type)
        if content is None:
            logger.warning("Файл фотографии %s отсутствует в хранилище", photo_id)
        return content

    async def update_photo(self, photo_id: UUID, record: UpdatePhoto) -> bool:
        """
        Изменить подпись, теги или место фотографии

        Новое место ставит фотографию среди остальных фото записи, остальные
        нумеруются подряд; повтор той же правки даёт тот же порядок.
        """
        async with self._stores() as stores:
            return await stores.photos.update(photo_id, record) is not None

    async def make_day_cover(self, photo_id: UUID) -> bool:
        """
        Сделать фото обложкой дня его записи; повтор той же правки ничего не меняет

        День блокируется, поэтому два одновременных выбора оставляют одну обложку.
        """
        async with self._stores() as stores:
            photo = await stores.photos.get(photo_id)
            if photo is None:
                return False
            if MediaKind.of(photo.content_type) is not MediaKind.PHOTO:
                raise NotAPictureError("Обложкой дня может быть только фото")
            day = await stores.entries.lock_day(photo.entry_id)
            if day is None:
                return False
            await stores.photos.set_day_cover(day, photo_id)
            return True

    async def delete_photo(self, photo_id: UUID) -> bool:
        """
        Удалить метаданные и файл фотографии
        """
        async with self._stores() as stores:
            deleted = await stores.photos.delete_many([photo_id])
        if deleted:
            await self._files.delete([str(photo_id)])
        return bool(deleted)


class InvalidFollowUpError(ValueError):
    """
    Тип записи на следующий день не найден или совпадает с самим шаблоном
    """


async def check_follow_up(
    templates: Templates, template_id: UUID | None, follow_up_id: UUID | None
) -> None:
    """
    Проверить, что тип записи на следующий день существует и это другой шаблон
    """
    if follow_up_id is None:
        return
    if follow_up_id == template_id:
        raise InvalidFollowUpError("Шаблон не может напоминать заполнить самого себя")
    if await templates.get(follow_up_id) is None:
        raise InvalidFollowUpError("Типа записи для следующего дня нет")


class TemplateService[Session](
    CrudService[Session, TemplateData, CreateTemplate, UpdateTemplate, BaseModel, Templates]
):
    """
    Управление шаблонами особых записей
    """

    async def all(self) -> list[TemplateData]:
        """
        Вернуть все шаблоны по алфавиту
        """
        async with self._repository() as repository:
            return list(await repository.all())

    @override
    async def create(self, record: CreateTemplate) -> UUID:
        """
        Создать шаблон; тип записи на следующий день должен существовать
        """
        async with self._repository() as repository:
            await check_follow_up(repository, None, record.follow_up_template_id)
            return (await repository.create(record)).id_

    @override
    async def update(self, record_id: UUID, record: UpdateTemplate) -> bool:
        """
        Изменить шаблон; заголовок проверяется по полям, которые останутся после правки

        Заголовки уже сохранённых записей обновятся при их следующей правке.
        """
        async with self._repository() as repository:
            if "follow_up_template_id" in record.model_fields_set:
                await check_follow_up(repository, record_id, record.follow_up_template_id)
            if {"fields", "title_pattern"} & record.model_fields_set:
                template = await repository.get(record_id)
                if template is None:
                    return False
                changed = record.model_dump(include={"fields", "title_pattern"}, exclude_unset=True)
                fields = changed.get("fields", template.fields)
                check_title_pattern(
                    changed.get("title_pattern", template.title_pattern), template_fields(fields)
                )
            return await repository.update(record_id, record) is not None

    async def delete(self, record_id: UUID) -> bool:
        """
        Удалить шаблон, по которому ещё нет записей

        Ограничение внешнего ключа не даёт удалить шаблон и при одновременном
        создании записи по нему.
        """
        async with self._repository() as repository:
            if entries := await repository.entries_count(record_id):
                raise TemplateInUseError(entries)
            return bool(await repository.delete_many([record_id]))
