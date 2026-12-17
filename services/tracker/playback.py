"""
Правило подготовки видео к просмотру в браузере
"""

from dataclasses import dataclass
from typing import Final

from services.tracker.media_formats import BROWSER_CONTAINERS
from services.tracker.schema.media import ProbedVideo

# Видео этих кодеков переносится в MP4 без перекодирования
COPIED_VIDEO_CODECS: Final = frozenset({"h264", "hevc", "vp9", "av1"})
# Звук этих кодеков браузеры играют из MP4; AC3, DTS, TrueHD перекодируются в AAC
COPIED_AUDIO_CODECS: Final = frozenset({"aac", "mp3", "opus", "flac"})
# В исходном MP4 или WebM браузер играет ещё и эти кодеки
DIRECT_VIDEO_CODECS: Final = COPIED_VIDEO_CODECS | {"vp8"}
DIRECT_AUDIO_CODECS: Final = COPIED_AUDIO_CODECS | {"vorbis"}


@dataclass(frozen=True, slots=True)
class PlaybackPlan:
    """
    Как собрать MP4 для браузера: какие потоки взять и что перекодировать
    """

    video: int
    audio: int | None
    copy_video: bool
    copy_audio: bool
    # HEVC в MP4 нужна метка hvc1, иначе Safari его не открывает
    hevc: bool


def playback_plan(
    content_type: str, probe: ProbedVideo, main_audio: int | None
) -> PlaybackPlan | None:
    """
    План перепаковки или None, если браузер сыграет исходный файл как есть

    Браузер всегда играет первую звуковую дорожку, поэтому выбранная основная
    дорожка не первой по счёту требует перепаковки даже у MP4.
    """
    if probe.video is None:
        return None
    audio = next((track for track in probe.audio if track.index == main_audio), None)
    first_audio = next(iter(probe.audio), None)
    direct = (
        content_type in BROWSER_CONTAINERS
        and probe.video.codec in DIRECT_VIDEO_CODECS
        and (audio is None or (audio is first_audio and audio.codec in DIRECT_AUDIO_CODECS))
    )
    if direct:
        return None
    return PlaybackPlan(
        video=probe.video.index,
        audio=audio.index if audio else None,
        copy_video=probe.video.codec in COPIED_VIDEO_CODECS,
        copy_audio=audio is not None and audio.codec in COPIED_AUDIO_CODECS,
        hevc=probe.video.codec == "hevc",
    )


def playback_key(media_key: str) -> str:
    """
    Ключ перепакованного MP4 рядом с исходным файлом
    """
    return f"{media_key}.play.mp4"


def subtitle_key(media_key: str, stream: int) -> str:
    """
    Ключ субтитров дорожки в WebVTT рядом с исходным файлом
    """
    return f"{media_key}.sub{stream}.vtt"
