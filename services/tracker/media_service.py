"""
Сценарии файлов позиций: загрузка фильмов, серий, аудиокниг и книг, выбор дорожек,
просмотр и закладка аудиокниги
"""

import asyncio
import logging
from collections.abc import AsyncIterable, Callable, Iterable
from dataclasses import dataclass, replace
from datetime import date
from pathlib import Path
from typing import Final
from uuid import UUID, uuid4

from services.common.db.transactions import Transactions
from services.common.db.unit_of_work import UnitOfWork
from services.common.files import (
    MediaFiles,
    StoredContent,
    StoredFile,
    UploadRules,
    save_then_record,
)
from services.tracker.chapters import ChapterNumber, parse_chapter
from services.tracker.contracts import ItemData, Items, MediaData, MediaStore, VideoTools
from services.tracker.enums import (
    CHAPTER_KINDS,
    EPISODIC_KINDS,
    MediaKind,
    PlaybackState,
    TitleKind,
    TrackStatus,
)
from services.tracker.episodes import EpisodeNumber, parse_episode
from services.tracker.ffmpeg import VideoToolError
from services.tracker.listening import bookmark
from services.tracker.media_formats import BROWSER_CONTAINERS, WEBVTT, actual_type, media_kind
from services.tracker.media_keys import media_keys, stored_probe
from services.tracker.playback import playback_key, playback_plan, subtitle_key
from services.tracker.schema.item import UpdateItem
from services.tracker.schema.media import (
    FILE_NAME_LENGTH,
    MediaSlot,
    ProbedVideo,
    UpdateMedia,
)
from services.tracker.service import ItemNotFoundError
from services.tracker.status_policy import with_status_dates

logger = logging.getLogger(__name__)

UNREADABLE_VIDEO: Final = "Не удалось прочитать дорожки видео"
PREPARATION_FAILED: Final = "Не удалось подготовить видео к просмотру"
MP4: Final = "video/mp4"
# Поля файла, от которых зависит прогресс позиции с закладкой
PLACE_FIELDS: Final = frozenset({"season", "episode"})


class MediaNotFoundError(LookupError):
    """
    Файл позиции не найден
    """


class UnknownTrackError(ValueError):
    """
    У видео нет выбранной звуковой дорожки или текстовых субтитров с таким номером
    """


class NotListenableError(ValueError):
    """
    Закладку можно поставить только на пронумерованный аудиофайл аудиокниги
    """


class DuplicateMediaError(Exception):
    """
    Такой же файл уже прикреплён к позиции; новый не сохраняется
    """

    def __init__(self, existing_id: UUID) -> None:
        """
        Запомнить уже сохранённый файл
        """
        super().__init__(existing_id)
        self.existing_id = existing_id


@dataclass(frozen=True, slots=True)
class AddedFile:
    """
    Сохранённый файл позиции и признак, что он уже был загружен раньше
    """

    media: MediaData
    duplicate: bool = False


@dataclass(frozen=True, slots=True)
class MediaStores:
    """
    Хранилища позиций и их файлов одной транзакции
    """

    items: Items
    media: MediaStore


async def next_episode(media: MediaStore, item_id: UUID, season: int | None) -> EpisodeNumber:
    """
    Номер файла без серии в имени: следующая серия за последней пронумерованной

    Сезон из имени ограничивает поиск этим сезоном, иначе серия продолжает последний сезон.
    """
    last = await media.last_episode(item_id, season)
    if last is None or last.episode is None:
        return EpisodeNumber(season=season, episode=1)
    return EpisodeNumber(season=last.season, episode=last.episode + 1)


def listened_place(media: MediaData) -> UpdateItem:
    """
    Прогресс позиции по файлу с закладкой; файл без тома не стирает том позиции
    """
    if media.season is None:
        return UpdateItem(progress=media.episode)
    return UpdateItem(season=media.season, progress=media.episode)


def initial_playback(
    kind: MediaKind, content_type: str, probe: ProbedVideo | None, main_audio: int | None
) -> tuple[PlaybackState, str | None]:
    """
    Состояние просмотра нового файла: книги, звук и готовые видео сразу доступны

    Видео, дорожки которого прочитать не удалось, браузер сыграет только из MP4 или WebM.
    """
    if kind is not MediaKind.VIDEO:
        return PlaybackState.READY, None
    if probe is None:
        playable = content_type in BROWSER_CONTAINERS
        return (PlaybackState.READY, None) if playable else (PlaybackState.FAILED, UNREADABLE_VIDEO)
    has_text_subtitles = any(track.text for track in probe.subtitles)
    planned = playback_plan(content_type, probe, main_audio) is not None
    return (PlaybackState.PREPARING if planned or has_text_subtitles else PlaybackState.READY), None


def safe_file_name(file_name: str) -> str:
    """
    Имя файла без пути и в пределах длины колонки
    """
    name = Path(file_name.replace("\\", "/")).name.strip() or "file"
    return name[-FILE_NAME_LENGTH:]


class MediaService[Session]:
    """
    Загрузка и правка файлов позиций, проверка дублей по SHA-256 и выдача содержимого
    """

    def __init__(
        self,
        engine: Transactions[Session],
        items_factory: Callable[[Session], Items],
        media_factory: Callable[[Session], MediaStore],
        files: MediaFiles,
        upload_rules: UploadRules,
        tools: VideoTools,
        request_preparation: Callable[[], None],
        today: Callable[[], date] = date.today,
    ) -> None:
        """
        Сохранить хранилища, файлы, правила загрузки, инструменты видео, сигнал подготовки
        и источник даты
        """
        self._stores = UnitOfWork(
            engine, lambda session: MediaStores(items_factory(session), media_factory(session))
        )
        self._files = files
        self._upload_rules = upload_rules
        self._tools = tools
        self._request_preparation = request_preparation
        self._today = today

    async def add(self, item_id: UUID, chunks: AsyncIterable[bytes], file_name: str) -> AddedFile:
        """
        Сохранить фильм, серию, главу аудиокниги или книгу у позиции

        Номер сезона и серии берётся из имени файла, у сериалов без номера в имени
        серия становится следующей по счёту. Глава аудиофайла ищется и в его тегах.
        Такой же файл, уже прикреплённый к позиции, не сохраняется второй раз.
        """
        media_id = uuid4()
        name = safe_file_name(file_name)

        async def record(stored: StoredFile) -> MediaData:
            """
            Прочитать дорожки видео или аудио и записать метаданные файла существующей позиции
            """
            played = media_kind(stored.content_type) is not MediaKind.DOCUMENT
            probe = await self._probe(stored.key) if played else None
            stored = replace(stored, content_type=actual_type(stored.content_type, probe))
            kind = media_kind(stored.content_type)
            async with self._stores() as stores:
                item = await stores.items.lock(item_id)
                if item is None:
                    raise ItemNotFoundError(item_id)
                if existing := await stores.media.same_in_item(item_id, stored.sha256):
                    raise DuplicateMediaError(existing.id_)
                slot = await self._slot(stores, item, media_id, stored, kind, name, probe)
                return await stores.media.create(slot)

        try:
            media = await save_then_record(
                self._files, str(media_id), chunks, self._upload_rules, record
            )
        except DuplicateMediaError as duplicate:
            async with self._stores() as stores:
                existing = await stores.media.get(duplicate.existing_id)
            if existing is None:
                raise
            return AddedFile(existing, duplicate=True)
        if media.playback is PlaybackState.PREPARING:
            self._request_preparation()
        return AddedFile(media)

    async def _probe(self, key: str) -> ProbedVideo | None:
        """
        Прочитать дорожки видео; без ffprobe или у повреждённого файла их нет
        """
        try:
            return await self._tools.probe(self._files.path(key))
        except VideoToolError as error:
            logger.warning("Не удалось прочитать дорожки видео %s: %s", key, error)
            return None

    async def _slot(
        self,
        stores: MediaStores,
        item: ItemData,
        media_id: UUID,
        stored: StoredFile,
        kind: MediaKind,
        file_name: str,
        probe: ProbedVideo | None,
    ) -> MediaSlot:
        """
        Метаданные нового файла: номер серии, дорожки по умолчанию и состояние просмотра
        """
        number = await self._number(stores.media, item, kind, file_name, probe)
        main_audio = probe.default_audio() if probe else None
        playback, error = initial_playback(kind, stored.content_type, probe, main_audio)
        return MediaSlot(
            id_=media_id,
            item_id=item.id_,
            kind=kind,
            content_type=stored.content_type,
            size=stored.size,
            sha256=stored.sha256,
            file_name=file_name,
            season=number.volume,
            episode=number.chapter,
            part=number.part,
            duration=probe.duration if probe else None,
            probe=probe,
            main_audio=main_audio,
            default_subtitle=probe.default_subtitle() if probe else None,
            playback=playback,
            playback_error=error,
        )

    @staticmethod
    async def _number(
        media: MediaStore,
        item: ItemData,
        kind: MediaKind,
        file_name: str,
        probe: ProbedVideo | None,
    ) -> ChapterNumber:
        """
        Номер файла: у аудио — том, глава и фрагмент, у остальных — сезон и серия

        Аудио книги и серия сериала без номера становятся следующими по счёту. Саундтрек
        фильма или сериала номера не получает, чтобы не сбить счёт серий.
        """
        if kind is MediaKind.AUDIO:
            if item.kind not in CHAPTER_KINDS:
                return ChapterNumber()
            number = parse_chapter(file_name, probe.tags if probe else None)
            sequential = True
        else:
            episode = parse_episode(file_name)
            number = ChapterNumber(episode.season, episode.episode)
            sequential = kind is MediaKind.VIDEO and item.kind in EPISODIC_KINDS
        if number.chapter is not None or not sequential:
            return number
        following = await next_episode(media, item.id_, number.volume)
        return ChapterNumber(following.season, following.episode, number.part)

    async def mark_listened(self, media_id: UUID) -> None:
        """
        Поставить закладку: файл прослушан последним, всё до него тоже прослушано

        Том и глава файла становятся прогрессом позиции, а запланированная аудиокнига
        переходит в процесс. Повторная отметка ничего не сдвигает, отметка более раннего
        файла возвращает закладку назад.
        """
        owner_id = await self._owner_id(media_id)
        async with self._stores() as stores:
            item, media = await self._locked(stores, owner_id, media_id)
            if item.kind is not TitleKind.AUDIOBOOK or media.kind is not MediaKind.AUDIO:
                raise NotListenableError("Прослушанное отмечается только у аудиокниг")
            if media.episode is None:
                raise NotListenableError("Сначала укажи номер главы у этого файла")
            changes = listened_place(media)
            if item.status is TrackStatus.PLANNED:
                changes = with_status_dates(
                    changes.model_copy(update={"status": TrackStatus.IN_PROGRESS}),
                    self._today(),
                    item.started_at,
                )
            await stores.items.update(item.id_, changes)
            await stores.media.mark_listened(media_id)

    async def _owner_id(self, media_id: UUID) -> UUID:
        """
        Позиция файла: её строку блокируют до чтения самого файла
        """
        media = await self._get(media_id)
        if media is None:
            raise MediaNotFoundError(media_id)
        return media.item_id

    @staticmethod
    async def _locked(
        stores: MediaStores, item_id: UUID, media_id: UUID
    ) -> tuple[ItemData, MediaData]:
        """
        Заблокировать позицию и прочитать её файл

        Файл читается после блокировки, иначе отметка и правка номера, пришедшие
        одновременно, записали бы в прогресс устаревшую главу.
        """
        item = await stores.items.lock(item_id)
        media = await stores.media.get(media_id)
        if item is None or media is None:
            raise MediaNotFoundError(media_id)
        return item, media

    async def update(self, media_id: UUID, record: UpdateMedia) -> MediaData:
        """
        Изменить название, номер, основную дорожку или субтитры по умолчанию

        Смена основной дорожки ставит видео на перепаковку: браузер играет первую дорожку.
        Новый номер файла с закладкой становится прогрессом позиции, иначе закладка пропадёт.
        """
        owner_id = await self._owner_id(media_id)
        async with self._stores() as stores:
            item, current = await self._locked(stores, owner_id, media_id)
            last, _ = bookmark(item.kind, item.media, item.season, item.progress)
            bookmarked = last is not None and last.id_ == media_id
            check_tracks(current, record)
            audio_changed = (
                "main_audio" in record.model_fields_set and record.main_audio != current.main_audio
            )
            updated = await stores.media.update(media_id, record)
            if updated is None:
                raise MediaNotFoundError(media_id)
            renumbered = not PLACE_FIELDS.isdisjoint(record.model_fields_set)
            if bookmarked and renumbered and updated.episode is not None:
                await stores.items.update(item.id_, listened_place(updated))
            if audio_changed:
                updated = await stores.media.request_preparation(media_id) or updated
        if audio_changed:
            self._request_preparation()
        return updated

    async def delete(self, media_id: UUID) -> bool:
        """
        Удалить метаданные файла, сам файл и его производные
        """
        async with self._stores() as stores:
            media = await stores.media.get(media_id)
            if media is None:
                return False
            await stores.media.delete_many([media_id])
        await self._files.delete(media_keys(media))
        return True

    async def content(self, media_id: UUID) -> StoredContent | None:
        """
        Исходный файл для скачивания под его именем
        """
        media = await self._get(media_id)
        if media is None:
            return None
        content = await self._files.content(str(media.id_), media.content_type)
        return None if content is None else replace(content, file_name=media.file_name)

    async def stream(self, media_id: UUID) -> StoredContent | None:
        """
        Файл для просмотра: перепакованный MP4, если он есть, иначе исходный
        """
        media = await self._get(media_id)
        if media is None:
            return None
        key = str(media.id_)
        if media.playback_file and (prepared := await self._files.content(playback_key(key), MP4)):
            return prepared
        return await self._files.content(key, media.content_type)

    async def subtitle(self, media_id: UUID, stream: int) -> StoredContent | None:
        """
        Текстовые субтитры дорожки в WebVTT
        """
        media = await self._get(media_id)
        probe = stored_probe(media) if media else None
        if media is None or probe is None:
            return None
        if not any(track.index == stream and track.text for track in probe.subtitles):
            return None
        return await self._files.content(subtitle_key(str(media.id_), stream), WEBVTT)

    async def _get(self, media_id: UUID) -> MediaData | None:
        """
        Прочитать файл позиции
        """
        async with self._stores() as stores:
            return await stores.media.get(media_id)


def check_tracks(media: MediaData, record: UpdateMedia) -> None:
    """
    Проверить, что выбранные дорожка и субтитры есть в этом видео
    """
    probe = stored_probe(media) or ProbedVideo()
    if "main_audio" in record.model_fields_set and record.main_audio not in {
        track.index for track in probe.audio
    }:
        raise UnknownTrackError("У видео нет такой звуковой дорожки")
    subtitle = record.default_subtitle
    if "default_subtitle" in record.model_fields_set and subtitle is not None:
        if subtitle not in {track.index for track in probe.subtitles if track.text}:
            raise UnknownTrackError("У видео нет таких текстовых субтитров")


class MediaPreparer[Session]:
    """
    Фоновая подготовка видео к просмотру: по одному файлу, чтобы не занять весь процессор

    Очередь — состояние «готовится» в базе, поэтому после перезапуска сервиса
    подготовка продолжается.
    """

    def __init__(
        self,
        engine: Transactions[Session],
        media_factory: Callable[[Session], MediaStore],
        files: MediaFiles,
        tools: VideoTools,
    ) -> None:
        """
        Сохранить хранилище, файлы и инструменты видео
        """
        self._media = UnitOfWork(engine, media_factory)
        self._files = files
        self._tools = tools
        self._wake = asyncio.Event()

    def wake(self) -> None:
        """
        Сообщить, что в очереди появилось видео
        """
        self._wake.set()

    async def run(self) -> None:
        """
        Готовить видео из очереди, пока сервис работает
        """
        self.wake()
        while True:
            await self._wake.wait()
            self._wake.clear()
            await self.drain()

    async def drain(self) -> int:
        """
        Подготовить все видео из очереди и вернуть число попыток
        """
        attempts = 0
        while (media := await self._next()) is not None:
            await self.prepare(media)
            attempts += 1
        return attempts

    async def _next(self) -> MediaData | None:
        """
        Видео, которое дольше всех ждёт подготовки
        """
        async with self._media() as store:
            return await store.next_to_prepare()

    async def prepare(self, media: MediaData) -> None:
        """
        Извлечь текстовые субтитры и собрать MP4, если браузер не сыграет исходный файл
        """
        key = str(media.id_)
        error: str | None = None
        prepared = False
        try:
            prepared = await self._build(media, key)
        except VideoToolError as failure:
            logger.warning("Не удалось подготовить видео %s: %s", key, failure)
            error = f"{PREPARATION_FAILED}: {failure}"
        except Exception:
            logger.exception("Не удалось подготовить видео %s", key)
            error = PREPARATION_FAILED
        async with self._media() as store:
            finished = await store.finish_preparation(media.id_, media.revision, prepared, error)
            gone = not finished and await store.get(media.id_) is None
        if gone:
            # Файл удалили во время подготовки: убрать то, что успели собрать
            await self._files.delete(media_keys(media))

    async def _build(self, media: MediaData, key: str) -> bool:
        """
        Собрать производные файлы и вернуть, нужен ли перепакованный MP4
        """
        probe = stored_probe(media)
        if probe is None:
            return False
        source = self._files.path(key)
        await self._extract_subtitles(source, key, (t.index for t in probe.subtitles if t.text))
        plan = playback_plan(media.content_type, probe, media.main_audio)
        if plan is None:
            await self._files.delete([playback_key(key)])
            return False
        await self._tools.remux(source, plan, self._files.path(playback_key(key)))
        return True

    async def _extract_subtitles(self, source: Path, key: str, streams: Iterable[int]) -> None:
        """
        Сохранить текстовые субтитры; дорожку, которую не удалось прочитать, пропустить
        """
        for stream in streams:
            target = self._files.path(subtitle_key(key, stream))
            if await asyncio.to_thread(target.is_file):
                continue
            try:
                await self._tools.extract_subtitle(source, stream, target)
            except VideoToolError as failure:
                logger.warning("Не удалось извлечь субтитры %s из %s: %s", stream, key, failure)
