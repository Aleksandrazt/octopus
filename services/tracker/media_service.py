"""
Сценарии файлов позиций: загрузка фильмов, серий и книг, выбор дорожек и просмотр
"""

import asyncio
import logging
from collections.abc import AsyncIterable, AsyncIterator, Callable, Iterable
from contextlib import asynccontextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import Final
from uuid import UUID, uuid4

from services.common.db.transactions import Transactions
from services.common.files import MediaFiles, StoredFile, UploadRules, save_then_record
from services.tracker.contracts import ItemData, Items, MediaData, MediaStore, VideoTools
from services.tracker.enums import EPISODIC_KINDS, MediaKind, PlaybackState
from services.tracker.episodes import EpisodeNumber, parse_episode
from services.tracker.ffmpeg import VideoToolError
from services.tracker.media_formats import BROWSER_CONTAINERS, media_kind
from services.tracker.media_keys import media_keys, stored_probe
from services.tracker.playback import playback_key, playback_plan, subtitle_key
from services.tracker.schema.media import (
    FILE_NAME_LENGTH,
    MediaSlot,
    ProbedVideo,
    UpdateMedia,
)
from services.tracker.service import ItemNotFoundError

logger = logging.getLogger(__name__)

UNREADABLE_VIDEO: Final = "Не удалось прочитать дорожки видео"
PREPARATION_FAILED: Final = "Не удалось подготовить видео к просмотру"
WEBVTT: Final = "text/vtt"
MP4: Final = "video/mp4"


class MediaNotFoundError(LookupError):
    """
    Файл позиции не найден
    """


class UnknownTrackError(ValueError):
    """
    У видео нет выбранной звуковой дорожки или текстовых субтитров с таким номером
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
class FileContent:
    """
    Путь к файлу на диске, его MIME-тип и имя для скачивания
    """

    path: Path
    content_type: str
    file_name: str | None = None


@dataclass(frozen=True, slots=True)
class MediaStores:
    """
    Хранилища позиций и их файлов одной транзакции
    """

    items: Items
    media: MediaStore


def needs_preparation(media: MediaData) -> bool:
    """
    Видео нужно перепаковать или извлечь из него текстовые субтитры
    """
    probe = stored_probe(media)
    if probe is None:
        return False
    has_text_subtitles = any(track.text for track in probe.subtitles)
    planned = playback_plan(media.content_type, probe, media.main_audio) is not None
    return planned or has_text_subtitles


async def next_episode(media: MediaStore, item_id: UUID, season: int | None) -> EpisodeNumber:
    """
    Номер файла без серии в имени: следующая серия за последней пронумерованной

    Сезон из имени ограничивает поиск этим сезоном, иначе серия продолжает последний сезон.
    """
    last = await media.last_episode(item_id, season)
    if last is None or last.episode is None:
        return EpisodeNumber(season=season, episode=1)
    return EpisodeNumber(season=last.season, episode=last.episode + 1)


def initial_playback(
    kind: MediaKind, content_type: str, probe: ProbedVideo | None, main_audio: int | None
) -> tuple[PlaybackState, str | None]:
    """
    Состояние просмотра нового файла: книги и готовые видео сразу доступны

    Видео, дорожки которого прочитать не удалось, браузер сыграет только из MP4 или WebM.
    """
    if kind is MediaKind.DOCUMENT:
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
    ) -> None:
        """
        Сохранить хранилища, файлы, правила загрузки, инструменты видео и сигнал подготовки
        """
        self._engine = engine
        self._items_factory = items_factory
        self._media_factory = media_factory
        self._files = files
        self._upload_rules = upload_rules
        self._tools = tools
        self._request_preparation = request_preparation

    @asynccontextmanager
    async def _stores(self) -> AsyncIterator[MediaStores]:
        """
        Открыть хранилища позиций и файлов в одной транзакции
        """
        async with self._engine.transaction() as session:
            yield MediaStores(self._items_factory(session), self._media_factory(session))

    async def add(self, item_id: UUID, chunks: AsyncIterable[bytes], file_name: str) -> AddedFile:
        """
        Сохранить фильм, серию или книгу у позиции

        Номер сезона и серии берётся из имени файла, у сериалов без номера в имени
        серия становится следующей по счёту. Такой же файл, уже прикреплённый
        к позиции, не сохраняется второй раз.
        """
        media_id = uuid4()
        name = safe_file_name(file_name)

        async def record(stored: StoredFile) -> MediaData:
            """
            Прочитать дорожки видео и записать метаданные файла существующей позиции
            """
            kind = media_kind(stored.content_type)
            probe = await self._probe(stored.key) if kind is MediaKind.VIDEO else None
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
        number = parse_episode(file_name)
        if number.episode is None and kind is MediaKind.VIDEO and item.kind in EPISODIC_KINDS:
            number = await next_episode(stores.media, item.id_, number.season)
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
            season=number.season,
            episode=number.episode,
            duration=probe.duration if probe else None,
            probe=probe,
            main_audio=main_audio,
            default_subtitle=probe.default_subtitle() if probe else None,
            playback=playback,
            playback_error=error,
        )

    async def update(self, media_id: UUID, record: UpdateMedia) -> MediaData:
        """
        Изменить название, номер, основную дорожку или субтитры по умолчанию

        Смена основной дорожки ставит видео на перепаковку: браузер играет первую дорожку.
        """
        async with self._stores() as stores:
            current = await stores.media.get(media_id)
            if current is None:
                raise MediaNotFoundError(media_id)
            check_tracks(current, record)
            audio_changed = (
                "main_audio" in record.model_fields_set and record.main_audio != current.main_audio
            )
            updated = await stores.media.update(media_id, record)
            if updated is None:
                raise MediaNotFoundError(media_id)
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

    async def content(self, media_id: UUID) -> FileContent | None:
        """
        Исходный файл для скачивания
        """
        media = await self._get(media_id)
        if media is None:
            return None
        path = self._files.path(str(media.id_))
        return FileContent(path, media.content_type, media.file_name) if path.is_file() else None

    async def stream(self, media_id: UUID) -> FileContent | None:
        """
        Файл для просмотра: перепакованный MP4, если он есть, иначе исходный
        """
        media = await self._get(media_id)
        if media is None:
            return None
        key = str(media.id_)
        if media.playback_file:
            prepared = self._files.path(playback_key(key))
            if prepared.is_file():
                return FileContent(prepared, MP4)
        source = self._files.path(key)
        return FileContent(source, media.content_type) if source.is_file() else None

    async def subtitle(self, media_id: UUID, stream: int) -> FileContent | None:
        """
        Текстовые субтитры дорожки в WebVTT
        """
        media = await self._get(media_id)
        probe = stored_probe(media) if media else None
        if media is None or probe is None:
            return None
        if not any(track.index == stream and track.text for track in probe.subtitles):
            return None
        path = self._files.path(subtitle_key(str(media.id_), stream))
        return FileContent(path, WEBVTT) if path.is_file() else None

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
        self._engine = engine
        self._media_factory = media_factory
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
        async with self._engine.transaction() as session:
            return await self._media_factory(session).next_to_prepare()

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
        async with self._engine.transaction() as session:
            store = self._media_factory(session)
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
            if target.is_file():
                continue
            try:
                await self._tools.extract_subtitle(source, stream, target)
            except VideoToolError as failure:
                logger.warning("Не удалось извлечь субтитры %s из %s: %s", stream, key, failure)
