"""
Проверки файлов позиций трекера: форматы, номера серий, дорожки, подготовка и дубли
"""

import asyncio
import shutil
import subprocess
import sys
import time
from pathlib import Path
from uuid import UUID, uuid4

import httpx
import pytest
from sqlalchemy import update

from services.common.db.config import database_url
from services.common.db.engine import DatabaseEngine
from services.common.files import LocalFileStorage, VideoType
from services.tracker import main as tracker_main
from services.tracker.episodes import EpisodeNumber, parse_episode
from services.tracker.ffmpeg import FfmpegTools, VideoToolError, parse_probe, remux_args
from services.tracker.main import app
from services.tracker.media_formats import BookType, MovieType, media_rules
from services.tracker.models.item import TrackedImage
from services.tracker.playback import PlaybackPlan, playback_plan
from services.tracker.schema.media import AudioTrack, ProbedVideo, SubtitleTrack, VideoStream
from tests.postgres import migrate_service

MKV_HEAD = b"\x1a\x45\xdf\xa3\x9f\x42\x86\x81\x01\x42\xf7\x81\x01\x42\x82\x88matroska"
WEBM_HEAD = b"\x1a\x45\xdf\xa3\x9f\x42\x86\x81\x01\x42\xf7\x81\x01\x42\x82\x84webm"
MP4_HEAD = b"\x00\x00\x00\x20ftypisom\x00\x00\x02\x00"
PDF = b"%PDF-1.7\n" + b"0" * 64
PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 32
VTT = b"WEBVTT\n\n00:00.000 --> 00:01.000\n\xd0\x9f\xd1\x80\xd0\xb8\xd0\xb2\xd0\xb5\xd1\x82\n"

# Фильм из MKV: русская AC3 по умолчанию, английская AAC, текстовые и картинные субтитры
MOVIE = ProbedVideo(
    duration=5400.5,
    video=VideoStream(index=0, codec="h264"),
    audio=[
        AudioTrack(index=1, codec="ac3", language="rus", channels=6, default=True),
        AudioTrack(index=2, codec="aac", language="eng", channels=2),
    ],
    subtitles=[
        SubtitleTrack(index=3, codec="subrip", language="rus", default=True),
        SubtitleTrack(index=4, codec="hdmv_pgs_subtitle", language="eng"),
    ],
)


@pytest.mark.parametrize(
    ("file_name", "expected"),
    [
        ("Twin.Peaks.S02E07.1080p.x264.mkv", EpisodeNumber(2, 7)),
        ("show s1.e12.mkv", EpisodeNumber(1, 12)),
        ("Friends 3x05 [720p].avi", EpisodeNumber(3, 5)),
        ("Тайны следствия 2 сезон 14 серия.mkv", EpisodeNumber(2, 14)),
        ("Мастер и Маргарита. Серия 4.mp4", EpisodeNumber(None, 4)),
        ("Сезон 3. Серия 8.mkv", EpisodeNumber(3, 8)),
        ("[SubsPlease] Frieren - 05 (1080p).mkv", EpisodeNumber(None, 5)),
        ("Lain [03].mkv", EpisodeNumber(None, 3)),
        ("Episode 10.webm", EpisodeNumber(None, 10)),
        ("Сталкер 1979 1080p.mkv", EpisodeNumber(None, None)),
        ("Blade.Runner.2049.2160p.HEVC.mkv", EpisodeNumber(None, None)),
    ],
)
def test_parse_episode(file_name, expected):
    """
    Найти сезон и серию в привычных разметках и не принять год или разрешение за серию
    """
    assert parse_episode(file_name) == expected


@pytest.mark.parametrize(
    ("head", "expected"),
    [
        (MKV_HEAD, MovieType.MATROSKA),
        (WEBM_HEAD, VideoType.WEBM),
        (MP4_HEAD, VideoType.MP4),
        (b"RIFF\x00\x00\x00\x00AVI LIST", MovieType.AVI),
        (b"G" + b"\x00" * 187 + b"G" + b"\x00" * 10, MovieType.MPEG_TS),
        (PDF, BookType.PDF),
        (b"PK\x03\x04" + b"\x00" * 26 + b"mimetypeapplication/epub+zip", BookType.EPUB),
        (b'<?xml version="1.0"?>\n<FictionBook xmlns="x">', BookType.FB2),
        (b"AT&TFORM\x00\x00DJVU", BookType.DJVU),
        (b"\x00" * 60 + b"BOOKMOBI", BookType.MOBI),
    ],
)
def test_media_formats(head, expected):
    """
    Узнать видео и книги по началу файла; MKV отличить от WebM по типу документа EBML
    """
    assert media_rules(10, 10).detect(head.ljust(64, b"\x00")) == expected


def test_media_rules_limit_video_and_books_apart():
    """
    У видео и книг свои ограничения размера
    """
    rules = media_rules(100, 5)
    assert rules.limit(MovieType.MATROSKA) == 100 and rules.limit(BookType.PDF) == 5


def test_playback_plan():
    """
    Сыграть MP4 как есть, а MKV, AC3 и неосновную первую дорожку перепаковать
    """
    mp4 = MOVIE.model_copy(update={"audio": [MOVIE.audio[1], MOVIE.audio[0]]})
    assert playback_plan(VideoType.MP4, mp4, 2) is None
    assert playback_plan(VideoType.MP4, mp4, 1) == PlaybackPlan(0, 1, True, False, False)
    assert playback_plan(MovieType.MATROSKA, MOVIE, 2) == PlaybackPlan(0, 2, True, True, False)
    xvid = MOVIE.model_copy(update={"video": VideoStream(index=0, codec="mpeg4")})
    assert playback_plan(MovieType.AVI, xvid, 2) == PlaybackPlan(0, 2, False, True, False)
    assert playback_plan(BookType.PDF, ProbedVideo(), None) is None


def test_remux_args_map_chosen_track():
    """
    Взять видео и выбранную дорожку, перекодировать AC3 и пометить HEVC для Safari
    """
    args = remux_args(Path("in.mkv"), PlaybackPlan(0, 1, True, False, True))
    assert args[args.index("-map") + 1] == "0:0" and "0:1" in args
    assert "-tag:v" in args and "aac" in args and args[-2:] == ["-f", "mp4"]


def test_parse_probe():
    """
    Разобрать ответ ffprobe: обложку не принять за видео, взять язык и признак основной
    """
    report = {
        "format": {"duration": "61.5"},
        "streams": [
            {
                "index": 0,
                "codec_type": "video",
                "codec_name": "mjpeg",
                "disposition": {"attached_pic": 1},
            },
            {"index": 1, "codec_type": "video", "codec_name": "hevc"},
            {
                "index": 2,
                "codec_type": "audio",
                "codec_name": "eac3",
                "channels": 6,
                "tags": {"language": "rus", "title": "Дубляж"},
                "disposition": {"default": 1},
            },
            {
                "index": 3,
                "codec_type": "subtitle",
                "codec_name": "ass",
                "disposition": {"forced": 1},
            },
        ],
    }
    probe = parse_probe(report)
    assert probe.video == VideoStream(index=1, codec="hevc") and probe.duration == 61.5
    assert probe.audio[0].title == "Дубляж" and probe.default_audio() == 2
    assert probe.subtitles[0].text and probe.subtitles[0].forced
    assert probe.default_subtitle() is None


def test_file_path_does_not_depend_on_disk(tmp_path, monkeypatch):
    """
    Путь файла по ключу не зависит от состояния диска

    На Windows resolve() файла, который в этот момент удаляет другая задача, отдаёт путь
    в другой записи, и удаление субтитров падало с «Недопустимый ключ файла».
    """
    storage = LocalFileStorage(tmp_path / "media")
    root = (tmp_path / "media").resolve()

    def racing_resolve(self, strict=False):
        return Path(tmp_path.anchor, "elsewhere", self.name)

    monkeypatch.setattr(Path, "resolve", racing_resolve)

    assert storage.path("a.sub3.vtt") == root / "a.sub3.vtt"
    for key in ("", ".", "..", "../x", "a/b", str(root / "x")):
        with pytest.raises(ValueError, match="Недопустимый ключ"):
            storage.path(key)


class FakeTools:
    """
    ffprobe и ffmpeg без процессов: дорожки фильма заданы, результаты — маленькие файлы
    """

    def __init__(self, *_args) -> None:
        """
        Начать без вызовов перепаковки
        """
        self.remuxed: list[PlaybackPlan] = []

    async def probe(self, source: Path) -> ProbedVideo:
        """
        Описать любое видео как фильм с двумя дорожками и двумя субтитрами
        """
        return MOVIE

    async def extract_subtitle(self, source: Path, stream: int, target: Path) -> None:
        """
        Записать короткие субтитры
        """
        target.write_bytes(VTT)

    async def remux(self, source: Path, plan: PlaybackPlan, target: Path) -> None:
        """
        Записать «перепакованный» файл с номером выбранной дорожки
        """
        self.remuxed.append(plan)
        target.write_bytes(MP4_HEAD + str(plan.audio).encode())


@pytest.fixture(scope="module")
def migrated_postgres():
    """
    Подготовить схему Tracker в тестовой базе
    """
    migrate_service("tracker", "tracker")


@pytest.fixture
async def client(migrated_postgres, tmp_path, monkeypatch):
    """
    Запустить Tracker с подменённым ffmpeg и отдельными каталогами кадров и фильмов
    """
    tools = FakeTools()
    monkeypatch.setattr(tracker_main, "FfmpegTools", lambda *_args: tools)
    monkeypatch.setenv("FILES_DIR", str(tmp_path / "files"))
    monkeypatch.setenv("MEDIA_DIR", str(tmp_path / "media"))
    monkeypatch.setenv("MAX_IMAGE_BYTES", "1024")
    monkeypatch.delenv("DIARY_URL", raising=False)
    monkeypatch.delenv("PUBLICATIONS_URL", raising=False)
    async with (
        app.router.lifespan_context(app),
        httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test") as http,
    ):
        http.tools = tools
        yield http


async def upload(client: httpx.AsyncClient, item_id: str, name: str, content: bytes):
    """
    Загрузить файл позиции телом запроса
    """
    return await client.post(
        f"/tracker/items/{item_id}/media", params={"name": name}, content=content
    )


async def media_of(client: httpx.AsyncClient, item_id: str) -> list[dict]:
    """
    Файлы позиции в порядке показа
    """
    return (await client.get(f"/tracker/items/{item_id}")).json()["media"]


async def settled(client: httpx.AsyncClient, item_id: str) -> list[dict]:
    """
    Дождаться, пока фоновая подготовка закончит все видео позиции
    """
    for _ in range(200):
        media = await media_of(client, item_id)
        if all(entry["playback"] != "preparing" for entry in media):
            return media
        await asyncio.sleep(0.02)
    raise AssertionError("Видео не подготовлено")


@pytest.mark.anyio
async def test_series_files_tracks_and_player(client, tmp_path):
    """
    Загрузить серии, выбрать дорожку и субтитры, поправить номер и посмотреть видео
    """
    created = await client.post("/tracker/items", json={"kind": "series", "title": "Твин Пикс"})
    item_id = created.json()["id"]
    media_dir = tmp_path / "media"
    try:
        first = await upload(client, item_id, "Twin.Peaks.S01E03.mkv", MKV_HEAD + b"3")
        assert first.status_code == 201
        body = first.json()
        assert (body["season"], body["episode"]) == (1, 3)
        assert body["kind"] == "video" and body["duration"] == 5400.5
        assert [track["index"] for track in body["audio_tracks"]] == [1, 2]
        assert body["main_audio"] == 1 and body["default_subtitle"] == 3
        assert [track["text"] for track in body["subtitle_tracks"]] == [True, False]
        assert body["duplicate"] is False

        again = await upload(client, item_id, "copy.mkv", MKV_HEAD + b"3")
        assert again.status_code == 200
        assert again.json()["id_"] == body["id_"] and again.json()["duplicate"] is True

        # Без номера в имени файл продолжает последний сезон, а не начинает серии заново
        unnamed = await upload(client, item_id, "пилот.mkv", MKV_HEAD + b"1")
        assert (unnamed.json()["season"], unnamed.json()["episode"]) == (1, 4)

        media = await settled(client, item_id)
        assert [(entry["season"], entry["episode"]) for entry in media] == [(1, 3), (1, 4)]
        assert all(entry["playback"] == "ready" for entry in media)
        media_id = body["id_"]

        stream = await client.get(f"/tracker/media/{media_id}/stream")
        assert stream.headers["content-type"] == "video/mp4" and stream.content.endswith(b"1")
        ranged = await client.get(
            f"/tracker/media/{media_id}/stream", headers={"Range": "bytes=0-3"}
        )
        assert ranged.status_code == 206 and len(ranged.content) == 4
        subtitles = await client.get(f"/tracker/media/{media_id}/subtitles/3")
        assert subtitles.headers["content-type"].startswith("text/vtt")
        assert subtitles.content == VTT
        assert (await client.get(f"/tracker/media/{media_id}/subtitles/4")).status_code == 404

        url = f"/tracker/media/{media_id}"
        switched = await client.patch(url, json={"main_audio": 2, "default_subtitle": None})
        assert switched.status_code == 200
        assert switched.json()["playback"] == "preparing"
        await settled(client, item_id)
        stream = await client.get(f"/tracker/media/{media_id}/stream")
        assert stream.content.endswith(b"2") and client.tools.remuxed[-1].audio == 2

        assert (await client.patch(url, json={"main_audio": 9})).status_code == 422
        assert (await client.patch(url, json={"default_subtitle": 4})).status_code == 422
        renumbered = await client.patch(
            url, json={"season": None, "episode": 0, "title": "Пилот (режиссёрская)"}
        )
        assert renumbered.json()["playback"] == "ready"
        media = await media_of(client, item_id)
        assert [entry["episode"] for entry in media] == [0, 4]
        assert media[0]["title"] == "Пилот (режиссёрская)"

        content = await client.get(f"{url}/content")
        assert content.content == MKV_HEAD + b"3"
        assert "Twin.Peaks.S01E03.mkv" in content.headers["content-disposition"]

        assert (await client.delete(url)).status_code == 200
        assert not [path for path in media_dir.iterdir() if path.name.startswith(media_id)]
        assert (await client.delete(url)).status_code == 404
    finally:
        await client.post("/tracker/items/bulk-delete", json=[item_id])
    assert not list(media_dir.iterdir())


@pytest.mark.anyio
@pytest.mark.parametrize(
    ("earlier", "new_name", "expected"),
    [
        ([], "пилот.mkv", (None, 1)),
        (["[SubsPlease] Frieren - 05.mkv"], "OVA.mkv", (None, 6)),
        (["Show.S02E07.mkv", "Show.S01E09.mkv"], "спешл.mkv", (2, 8)),
        (["Show.S01E02.mkv", "Show.S02E01.mkv"], "Show 1 сезон.mkv", (1, 3)),
        (["Show.S01E02.mkv"], "Show 3 сезон.mkv", (3, 1)),
    ],
)
async def test_unnumbered_episode_follows_last_one(client, earlier, new_name, expected):
    """
    Файл без серии в имени продолжает последнюю серию, а сезон из имени ограничивает поиск
    """
    created = await client.post("/tracker/items", json={"kind": "anime", "title": "Сериал"})
    item_id = created.json()["id"]
    try:
        for position, name in enumerate(earlier):
            await upload(client, item_id, name, MKV_HEAD + bytes([position]))
        added = (await upload(client, item_id, new_name, MKV_HEAD + b"new")).json()
        assert (added["season"], added["episode"]) == expected
    finally:
        await client.post("/tracker/items/bulk-delete", json=[item_id])


@pytest.mark.anyio
async def test_book_file_and_rejected_formats(client):
    """
    Книгу открыть сразу, чужой формат и неизвестную позицию отклонить
    """
    created = await client.post("/tracker/items", json={"kind": "book", "title": "Пикник"})
    item_id = created.json()["id"]
    try:
        book = await upload(client, item_id, r"C:\Books\Пикник на обочине.pdf", PDF)
        assert book.status_code == 201
        body = book.json()
        assert body["kind"] == "document" and body["playback"] == "ready"
        assert body["file_name"] == "Пикник на обочине.pdf" and body["episode"] is None
        content = await client.get(body["content_url"])
        assert content.headers["content-type"] == "application/pdf"
        assert content.headers["content-disposition"].startswith("inline")
        assert content.headers["x-content-type-options"] == "nosniff"
        # Читалка PDF в Chrome не работает в песочнице CSP
        assert "content-security-policy" not in content.headers

        rejected = await upload(client, item_id, "notes.txt", b"plain text " * 10)
        assert rejected.status_code == 415
        missing = await upload(client, str(uuid4()), "a.pdf", PDF)
        assert missing.status_code == 404
        assert (await client.patch(f"/tracker/media/{uuid4()}", json={})).status_code == 404
    finally:
        await client.post("/tracker/items/bulk-delete", json=[item_id])


@pytest.mark.anyio
async def test_movie_without_ffprobe_plays_only_browser_formats(client):
    """
    Без ffprobe MP4 играет из исходного файла, а MKV помечается как неподготовленный
    """

    async def broken_probe(source: Path) -> ProbedVideo:
        """
        ffprobe не установлен
        """
        from services.tracker.ffmpeg import VideoToolError

        raise VideoToolError("ffprobe не установлен")

    client.tools.probe = broken_probe
    created = await client.post("/tracker/items", json={"kind": "movie", "title": "Сталкер"})
    item_id = created.json()["id"]
    try:
        mp4 = (await upload(client, item_id, "Сталкер.mp4", MP4_HEAD + b"x")).json()
        assert mp4["playback"] == "ready" and mp4["audio_tracks"] == []
        mkv = (await upload(client, item_id, "Сталкер.mkv", MKV_HEAD + b"x")).json()
        assert mkv["playback"] == "failed" and mkv["playback_error"]
        stream = await client.get(mp4["stream_url"])
        assert stream.headers["content-type"] == "video/mp4"
    finally:
        await client.post("/tracker/items/bulk-delete", json=[item_id])


@pytest.mark.anyio
async def test_same_image_is_not_saved_twice(client, tmp_path):
    """
    Второй такой же кадр позиции не сохраняется, у другой позиции — сохраняется
    """
    ids = [
        (await client.post("/tracker/items", json={"kind": "movie", "title": title})).json()["id"]
        for title in ("Солярис", "Зеркало")
    ]
    try:
        first = await client.post(f"/tracker/items/{ids[0]}/images", files={"file": ("a.png", PNG)})
        assert first.status_code == 201 and first.json()["duplicate"] is False
        again = await client.post(f"/tracker/items/{ids[0]}/images", files={"file": ("b.png", PNG)})
        assert again.status_code == 200
        assert again.json() == {"id": first.json()["id"], "duplicate": True}
        other = await client.post(f"/tracker/items/{ids[1]}/images", files={"file": ("a.png", PNG)})
        assert other.status_code == 201
        item = (await client.get(f"/tracker/items/{ids[0]}")).json()
        assert len(item["images"]) == 1
        assert len(list((tmp_path / "files").iterdir())) == 2
    finally:
        await client.post("/tracker/items/bulk-delete", json=ids)


@pytest.mark.anyio
async def test_fill_missing_image_sha256(client):
    """
    Досчитать хеш кадра, загруженного до проверки дублей, и затем узнать его дубль
    """
    item_id = (await client.post("/tracker/items", json={"kind": "game", "title": "Disco"})).json()[
        "id"
    ]
    engine = DatabaseEngine(database_url())
    try:
        image_id = (
            await client.post(f"/tracker/items/{item_id}/images", files={"file": ("a.png", PNG)})
        ).json()["id"]
        async with engine.transaction() as session:
            await session.execute(
                update(TrackedImage).where(TrackedImage.id_ == UUID(image_id)).values(sha256=None)
            )
        assert await app.state.tracker_service.fill_missing_sha256() >= 1
        again = await client.post(
            f"/tracker/items/{item_id}/images", files={"file": ("a.png", PNG)}
        )
        assert again.json() == {"id": image_id, "duplicate": True}
    finally:
        await client.post("/tracker/items/bulk-delete", json=[item_id])
        await engine.dispose()


@pytest.mark.anyio
async def test_fb2_is_downloaded_not_rendered(client):
    """
    FB2 со скриптом скачивается вложением как octet-stream в песочнице и без угадывания типа
    """
    created = await client.post("/tracker/items", json={"kind": "book", "title": "Скрипт"})
    item_id = created.json()["id"]
    book = (
        b'<?xml version="1.0"?>\n<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0">'
        b'<script xmlns="http://www.w3.org/1999/xhtml">alert(1)</script></FictionBook>'
    )
    try:
        added = await upload(client, item_id, "книга.fb2", book)
        assert added.status_code == 201, added.text
        content = await client.get(added.json()["content_url"])
        assert content.content == book
        assert content.headers["content-type"] == "application/octet-stream"
        assert content.headers["content-disposition"].startswith("attachment")
        assert content.headers["x-content-type-options"] == "nosniff"
        assert content.headers["content-security-policy"] == "sandbox"
        stream = await client.get(added.json()["stream_url"])
        assert stream.headers["content-type"] == "application/octet-stream"
        assert stream.headers["content-disposition"].startswith("attachment")
    finally:
        await client.post("/tracker/items/bulk-delete", json=[item_id])


def test_remux_reads_only_local_files_of_supported_formats():
    """
    ffmpeg открывает загруженный файл только с диска и только демультиплексорами видео
    """
    args = remux_args(Path("in.mkv"), PlaybackPlan(0, 1, True, False, True))
    source = args.index("-i")
    assert args[args.index("-protocol_whitelist") + 1] == "file"
    assert "hls" not in args[args.index("-format_whitelist") + 1].split(",")
    assert args.index("-protocol_whitelist") < source


def test_ffmpeg_process_is_stopped_on_timeout():
    """
    Зависший процесс снимается по таймауту, а ошибка объясняет причину

    Процессы запускаются в цикле по умолчанию: на Windows он умеет подпроцессы.
    """
    started = time.monotonic()
    hanging = FfmpegTools()._run(sys.executable, ["-c", "import time; time.sleep(30)"], 0.5)
    with pytest.raises(VideoToolError, match="не уложился"):
        asyncio.run(hanging)
    assert time.monotonic() - started < 10


@pytest.fixture
def real_ffmpeg(tmp_path):
    """
    Настоящие ffmpeg и ffprobe и короткий MKV с субтитрами; без ffmpeg тест пропускается
    """
    if shutil.which("ffmpeg") is None or shutil.which("ffprobe") is None:
        pytest.skip("Требуется ffmpeg")
    subtitles = tmp_path / "s.srt"
    subtitles.write_text("1\n00:00:00,000 --> 00:00:01,000\nПривет\n", encoding="utf-8")
    movie = tmp_path / "movie"
    subprocess.run(
        [
            "ffmpeg", "-v", "error", "-y",
            "-f", "lavfi", "-i", "testsrc=duration=1:size=64x64:rate=5",
            "-f", "lavfi", "-i", "sine=duration=1",
            "-i", str(subtitles),
            "-map", "0", "-map", "1", "-map", "2", "-shortest", "-f", "matroska", str(movie),
        ],
        check=True,
    )  # fmt: skip
    return movie


def test_real_ffmpeg_reads_remuxes_and_refuses_playlists(real_ffmpeg, tmp_path):
    """
    Белые списки протоколов и форматов не мешают MKV без расширения, но отсекают HLS
    """
    asyncio.run(check_real_ffmpeg(real_ffmpeg, tmp_path))


async def check_real_ffmpeg(movie: Path, tmp_path: Path) -> None:
    """
    Прочитать дорожки, достать субтитры, перепаковать фильм и отказаться от плейлиста
    """
    tools = FfmpegTools()
    probe = await tools.probe(movie)
    assert probe.video is not None and len(probe.audio) == 1 and len(probe.subtitles) == 1

    vtt = tmp_path / "out.vtt"
    await tools.extract_subtitle(movie, probe.subtitles[0].index, vtt)
    assert "Привет" in vtt.read_text(encoding="utf-8")
    mp4 = tmp_path / "out.mp4"
    plan = PlaybackPlan(probe.video.index, probe.audio[0].index, False, False, False)
    await tools.remux(movie, plan, mp4)
    assert mp4.stat().st_size > 0

    playlist = tmp_path / "playlist"
    playlist.write_text("#EXTM3U\n#EXTINF:1,\nhttp://127.0.0.1:9/x.ts\n#EXT-X-ENDLIST\n")
    with pytest.raises(VideoToolError):
        await tools.probe(playlist)
