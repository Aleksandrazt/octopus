"""
Ключи файла позиции и его производных в файловом хранилище
"""

from services.tracker.contracts import MediaData
from services.tracker.playback import playback_key, subtitle_key
from services.tracker.schema.media import ProbedVideo


def stored_probe(media: MediaData) -> ProbedVideo | None:
    """
    Дорожки видео, сохранённые при загрузке
    """
    return ProbedVideo.model_validate(media.probe) if media.probe else None


def media_keys(media: MediaData) -> list[str]:
    """
    Ключи исходного файла и всех его производных: MP4 для браузера и субтитров
    """
    key = str(media.id_)
    probe = stored_probe(media)
    subtitles = [subtitle_key(key, track.index) for track in probe.subtitles] if probe else []
    return [key, playback_key(key), *subtitles]
