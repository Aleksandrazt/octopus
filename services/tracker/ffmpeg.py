"""
Чтение дорожек видео и аудио и перепаковка через ffprobe и ffmpeg

Входной файл загружен пользователем, поэтому ffmpeg читает его только с диска и только
демультиплексорами поддерживаемых форматов, а зависший процесс снимается по таймауту.
"""

import asyncio
import json
import os
import signal
from collections.abc import Mapping, Sequence
from contextlib import suppress
from pathlib import Path
from typing import Any, Final

from services.tracker.playback import PlaybackPlan
from services.tracker.schema.media import (
    MAX_NUMBER,
    AudioTags,
    AudioTrack,
    ProbedVideo,
    SubtitleTrack,
    VideoStream,
)

# Сколько байт сообщения об ошибке ffmpeg сохранять: конец вывода объясняет причину
ERROR_TAIL_CHARS: Final = 500
# Перекодирование для браузера: быстрее и с совместимым профилем, качество близко к исходному
X264_ARGS: Final = ("-c:v", "libx264", "-preset", "veryfast", "-crf", "21", "-pix_fmt", "yuv420p")
AAC_ARGS: Final = ("-c:a", "aac", "-b:a", "192k", "-ac", "2")
# Демультиплексоры форматов из media_formats: MP4, MOV и M4A, MKV и WebM, AVI,
# MPEG-TS, MP3, AAC, OGG, FLAC и WAV.
# Плейлисты HLS, concat и сетевые протоколы для загруженного файла недоступны
DEMUXERS: Final = "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,mpegts,mp3,aac,ogg,flac,wav"
INPUT_ARGS: Final = ("-protocol_whitelist", "file", "-format_whitelist", DEMUXERS)
DEFAULT_PROBE_SECONDS: Final = 120
# Перекодирование длинного фильма на слабом процессоре занимает часы
DEFAULT_CONVERT_SECONDS: Final = 6 * 3600
# Процесс запускается в своей группе, чтобы по таймауту снять его вместе с потомками
POSIX: Final = os.name == "posix"


class VideoToolError(RuntimeError):
    """
    ffprobe или ffmpeg не смогли обработать файл или не установлены
    """


def _tag(stream: Mapping[str, Any], name: str) -> str | None:
    """
    Значение тега потока: язык или название дорожки
    """
    value = stream.get("tags", {}).get(name)
    return str(value) if value else None


def _flag(stream: Mapping[str, Any], name: str) -> bool:
    """
    Признак потока из disposition: основной, принудительный, обложка
    """
    return bool(stream.get("disposition", {}).get(name))


def _leading_int(value: str | None) -> int | None:
    """
    Номер из тега вида «5» или «5/20»; остальное и слишком большие числа — None
    """
    number = (value or "").partition("/")[0].strip()
    if not number.isdecimal() or len(number) > len(str(MAX_NUMBER)):
        return None
    return parsed if (parsed := int(number)) <= MAX_NUMBER else None


def parse_tags(report: Mapping[str, Any]) -> AudioTags:
    """
    Название, номер дорожки и диска; OGG хранит теги у потока, остальные — у файла

    Имена тегов сравниваются без учёта регистра: во FLAC они бывают прописными.
    """
    sources = [*report.get("streams", []), report.get("format", {})]
    tags = {
        name.casefold(): str(value)
        for source in sources
        for name, value in source.get("tags", {}).items()
    }
    return AudioTags(
        title=tags.get("title"),
        track=_leading_int(tags.get("track")),
        disc=_leading_int(tags.get("disc")),
    )


def parse_probe(report: Mapping[str, Any]) -> ProbedVideo:
    """
    Разобрать JSON ffprobe: видеопоток без обложек, звук и субтитры по порядку
    """
    streams: Sequence[Mapping[str, Any]] = report.get("streams", [])
    by_type = {
        kind: [stream for stream in streams if stream.get("codec_type") == kind]
        for kind in ("video", "audio", "subtitle")
    }
    video = next((s for s in by_type["video"] if not _flag(s, "attached_pic")), None)
    duration = report.get("format", {}).get("duration")
    return ProbedVideo(
        duration=float(duration) if duration else None,
        video=VideoStream(index=video["index"], codec=video.get("codec_name")) if video else None,
        audio=[
            AudioTrack(
                index=stream["index"],
                codec=stream.get("codec_name"),
                language=_tag(stream, "language"),
                title=_tag(stream, "title"),
                channels=stream.get("channels"),
                default=_flag(stream, "default"),
            )
            for stream in by_type["audio"]
        ],
        subtitles=[
            SubtitleTrack(
                index=stream["index"],
                codec=stream.get("codec_name"),
                language=_tag(stream, "language"),
                title=_tag(stream, "title"),
                default=_flag(stream, "default"),
                forced=_flag(stream, "forced"),
            )
            for stream in by_type["subtitle"]
        ],
        tags=parse_tags(report),
    )


def remux_args(source: Path, plan: PlaybackPlan) -> list[str]:
    """
    Аргументы ffmpeg для MP4 с одной звуковой дорожкой и быстрым стартом просмотра

    Путь результата добавляет вызывающий: ffmpeg пишет во временный файл.
    """
    args = ["-nostdin", "-y", *INPUT_ARGS, "-i", str(source), "-map", f"0:{plan.video}"]
    if plan.audio is not None:
        args += ["-map", f"0:{plan.audio}"]
    args += ["-c:v", "copy"] if plan.copy_video else X264_ARGS
    if plan.copy_video and plan.hevc:
        args += ["-tag:v", "hvc1"]
    if plan.audio is not None:
        args += ["-c:a", "copy"] if plan.copy_audio else AAC_ARGS
    return [*args, "-sn", "-dn", "-movflags", "+faststart", "-f", "mp4"]


class FfmpegTools:
    """
    Запускает ffprobe и ffmpeg; результат пишется во временный файл и подменяет готовый
    """

    def __init__(
        self,
        ffprobe: str = "ffprobe",
        ffmpeg: str = "ffmpeg",
        probe_seconds: float = DEFAULT_PROBE_SECONDS,
        convert_seconds: float = DEFAULT_CONVERT_SECONDS,
    ) -> None:
        """
        Запомнить исполняемые файлы ffprobe и ffmpeg и предельное время их работы
        """
        self._ffprobe = ffprobe
        self._ffmpeg = ffmpeg
        self._probe_seconds = probe_seconds
        self._convert_seconds = convert_seconds

    async def probe(self, source: Path) -> ProbedVideo:
        """
        Описать потоки файла по выводу ffprobe в JSON
        """
        output = await self._run(
            self._ffprobe,
            [
                "-v",
                "error",
                *INPUT_ARGS,
                "-print_format",
                "json",
                "-show_format",
                "-show_streams",
                str(source),
            ],
            self._probe_seconds,
        )
        try:
            return parse_probe(json.loads(output))
        except (ValueError, KeyError, TypeError) as error:
            raise VideoToolError("ffprobe вернул непонятный ответ") from error

    async def extract_subtitle(self, source: Path, stream: int, target: Path) -> None:
        """
        Сохранить дорожку субтитров в WebVTT
        """
        args = [
            "-nostdin",
            "-y",
            *INPUT_ARGS,
            "-i",
            str(source),
            "-map",
            f"0:{stream}",
            "-c:s",
            "webvtt",
        ]
        await self._produce(target, [*args, "-f", "webvtt"])

    async def remux(self, source: Path, plan: PlaybackPlan, target: Path) -> None:
        """
        Собрать MP4 для браузера по плану
        """
        await self._produce(target, remux_args(source, plan))

    async def _produce(self, target: Path, args: list[str]) -> None:
        """
        Записать результат ffmpeg во временный файл и заменить им готовый
        """
        partial = target.with_name(f"{target.name}.part")
        try:
            await self._run(
                self._ffmpeg, ["-v", "error", *args, str(partial)], self._convert_seconds
            )
            await asyncio.to_thread(partial.replace, target)
        finally:
            await asyncio.to_thread(partial.unlink, missing_ok=True)

    async def _run(self, program: str, args: list[str], timeout: float) -> bytes:
        """
        Запустить процесс и вернуть его вывод; при отмене задачи или таймауте остановить его
        """
        try:
            process = await asyncio.create_subprocess_exec(
                program,
                *args,
                stdin=asyncio.subprocess.DEVNULL,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
                start_new_session=POSIX,
            )
        except OSError as error:
            raise VideoToolError(f"{program} не установлен") from error
        try:
            async with asyncio.timeout(timeout):
                output, errors = await process.communicate()
        except TimeoutError:
            await _stop(process)
            raise VideoToolError(f"{program} не уложился в {timeout:g} с") from None
        except asyncio.CancelledError:
            await _stop(process)
            raise
        if process.returncode != 0:
            message = errors.decode("utf-8", errors="replace").strip()[-ERROR_TAIL_CHARS:]
            raise VideoToolError(message or f"{program} завершился с кодом {process.returncode}")
        return output


async def _stop(process: asyncio.subprocess.Process) -> None:
    """
    Снять процесс вместе с его группой и дождаться завершения
    """
    with suppress(ProcessLookupError):
        if POSIX:
            os.killpg(process.pid, signal.SIGKILL)
        else:
            process.kill()
    await process.wait()
