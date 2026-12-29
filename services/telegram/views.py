"""
Сообщения бота из данных разделов: день, трекер, карточка позиции и цитаты
"""

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from html import escape
from typing import Any, Final
from zoneinfo import ZoneInfo

from services.telegram.audiobook_views import (
    AUDIO_KIND,
    AUDIOBOOK_KIND,
    bookmark_line,
    chapter_label,
    keeps_bookmark,
    listen_rows,
)
from services.telegram.buttons import button
from services.telegram.callbacks import Action, pack_day, pack_id
from services.telegram.contracts import Button, Reply
from services.telegram.pending import Target
from services.telegram.text import bold, html, short
from services.telegram.watch_links import WatchLink

WEEKDAYS: Final = (
    "Понедельник",
    "Вторник",
    "Среда",
    "Четверг",
    "Пятница",
    "Суббота",
    "Воскресенье",
)
MONTHS: Final = (
    "января",
    "февраля",
    "марта",
    "апреля",
    "мая",
    "июня",
    "июля",
    "августа",
    "сентября",
    "октября",
    "ноября",
    "декабря",
)
DONE_MARK: Final = "✅"
OPEN_MARK: Final = "⬜"
# Telegram показывает до 100 кнопок; длинный день режется, остальное видно в тексте
DAY_BUTTONS_LIMIT: Final = 40
TRACKER_BUTTONS_LIMIT: Final = 40
MEDIA_BUTTONS_LIMIT: Final = 30
QUOTES_LIMIT: Final = 30
COMMENT_LIMIT: Final = 600
MEGABYTE: Final = 1024 * 1024


@dataclass(frozen=True, slots=True)
class KindView:
    """
    Как показать вид позиции: значок, название, группа «сейчас» и единица прогресса
    """

    icon: str
    label: str
    group: str
    unit: str | None = None


WATCHING: Final = "Смотрю"
KIND_VIEWS: Final[Mapping[str, KindView]] = {
    "book": KindView("📖", "Книга", "Читаю", "стр."),
    "game": KindView("🎮", "Игра", "Играю"),
    "movie": KindView("🎬", "Фильм", WATCHING),
    "cartoon": KindView("🎬", "Мультфильм", WATCHING, "серия"),
    "series": KindView("📺", "Сериал", WATCHING, "серия"),
    "anime": KindView("📺", "Аниме", WATCHING, "серия"),
    "playlist": KindView("▶️", "Плейлист", WATCHING, "ролик"),
    AUDIOBOOK_KIND: KindView("🎧", "Аудиокнига", "Слушаю", "глава"),
}
DEFAULT_KIND: Final = KindView("•", "Позиция", WATCHING)
GROUP_ORDER: Final = ("Читаю", "Слушаю", WATCHING, "Играю")
STATUS_LABELS: Final[Mapping[str, str]] = {
    "planned": "хочу",
    "in_progress": "в процессе",
    "completed": "завершено",
    "dropped": "брошено",
}


def day_title(day: date) -> str:
    """
    «Среда, 17 декабря»
    """
    return f"{WEEKDAYS[day.weekday()]}, {day.day} {MONTHS[day.month - 1]}"


def clock(value: str | None) -> str | None:
    """
    Время дела «09:30» из «09:30:00»
    """
    return value[:5] if value else None


def span(start: str | None, end: str | None) -> str:
    """
    «09:30–10:00 », «09:30 » или пусто
    """
    if not start:
        return ""
    return f"{start}–{end} " if end else f"{start} "


def event_time(event: Mapping[str, Any], zone: ZoneInfo) -> str:
    """
    Время события календаря в часовом поясе пользователя
    """
    if event.get("all_day") or not event.get("start"):
        return "весь день · "
    start = datetime.fromisoformat(event["start"]).astimezone(zone).strftime("%H:%M")
    end = event.get("end")
    finish = datetime.fromisoformat(end).astimezone(zone).strftime("%H:%M") if end else None
    return span(start, finish)


def calendar_lines(calendar: Mapping[str, Any], zone: ZoneInfo) -> list[str]:
    """
    События календаря или причина, по которой их нет
    """
    events = calendar.get("events") or []
    lines = [
        f"🗓 {html(event_time(event, zone))}{html(event['title'])}"
        + (f" <i>({html(event['location'])})</i>" if event.get("location") else "")
        for event in events
    ]
    if calendar.get("error"):
        lines.append(f"<i>Календарь: {html(calendar['error'])}</i>")
    return lines


def item_line(item: Mapping[str, Any]) -> str:
    """
    Дело одной строкой: отметка, время и название
    """
    mark = DONE_MARK if item.get("done") else OPEN_MARK
    when = span(clock(item.get("start_time")), clock(item.get("end_time")))
    title = html(item["title"])
    return f"{mark} {html(when)}{f'<s>{title}</s>' if item.get('done') else title}"


def day_reply(plan: Mapping[str, Any], day: date, zone: ZoneInfo) -> Reply:
    """
    План дня с кнопками отметки дел и перехода на соседние дни
    """
    items: Sequence[Mapping[str, Any]] = plan.get("items") or []
    events = calendar_lines(plan.get("calendar") or {}, zone)
    done = sum(1 for item in items if item.get("done"))
    lines = [f"📅 {bold(day_title(day))}"]
    if events:
        lines += ["", *events]
    lines += ["", *(item_line(item) for item in items)] if items else ["", "Дел нет"]
    if items:
        lines += ["", f"Сделано {done} из {len(items)}"]
    buttons: list[list[Button]] = [
        [
            button(
                f"{DONE_MARK if item.get('done') else OPEN_MARK} {item['title']}",
                Action.DONE,
                pack_id(item["id_"]),
                "0" if item.get("done") else "1",
                pack_day(day),
            )
        ]
        for item in items[:DAY_BUTTONS_LIMIT]
    ]
    buttons.append(
        [
            button("◀️", Action.DAY, pack_day(day - timedelta(days=1))),
            button("🔄", Action.DAY, pack_day(day)),
            button("▶️", Action.DAY, pack_day(day + timedelta(days=1))),
        ]
    )
    buttons.append([button("🎬 Что сейчас в трекере", Action.TRACKER)])
    return Reply("\n".join(lines), buttons)


def kind_view(item: Mapping[str, Any]) -> KindView:
    """
    Вид позиции для показа
    """
    return KIND_VIEWS.get(item.get("kind", ""), DEFAULT_KIND)


def progress_text(item: Mapping[str, Any], unit: str | None) -> str | None:
    """
    «серия 5 из 12», «стр. 120»; без единицы или прогресса — ничего
    """
    progress = item.get("progress")
    if unit is None or progress is None:
        return None
    total = item.get("progress_total")
    return f"{unit} {progress}" + (f" из {total}" if total else "")


def tracker_reply(items: Sequence[Mapping[str, Any]], today: date) -> Reply:
    """
    Что сейчас читаю, смотрю и играю: группы в тексте, кнопка карточки у каждой позиции
    и переход к плану дня
    """
    to_plan = [button("📅 План на сегодня", Action.DAY, pack_day(today))]
    if not items:
        return Reply("Сейчас ничего не читаю, не слушаю, не смотрю и не играю", [to_plan])
    groups: dict[str, list[Mapping[str, Any]]] = {}
    for item in items:
        groups.setdefault(kind_view(item).group, []).append(item)
    lines: list[str] = []
    for group in sorted(groups, key=lambda name: GROUP_ORDER.index(name)):
        lines += ["", bold(group)]
        for item in groups[group]:
            view = kind_view(item)
            progress = progress_text(item, view.unit)
            lines.append(
                f"{view.icon} {html(item['title'])}" + (f" · {html(progress)}" if progress else "")
            )
    buttons = [
        [button(f"{kind_view(item).icon} {item['title']}", Action.ITEM, pack_id(item["id_"]))]
        for item in items[:TRACKER_BUTTONS_LIMIT]
    ]
    return Reply("\n".join(lines).strip(), [*buttons, to_plan])


def item_text(item: Mapping[str, Any]) -> str:
    """
    Карточка позиции: название, сведения, прогресс, оценка и мысли
    """
    view = kind_view(item)
    facts = [view.label, item.get("creator"), item.get("year"), item.get("platform")]
    lines = [
        f"{view.icon} {bold(item['title'])}",
        html(" · ".join(str(fact) for fact in facts if fact)),
        f"Статус: {html(STATUS_LABELS.get(item.get('status', ''), item.get('status', '')))}",
    ]
    if item.get("season") is not None:
        lines.append(f"{'Том' if keeps_bookmark(item) else 'Сезон'} {item['season']}")
    if progress := progress_text(item, view.unit):
        lines.append(html(progress.capitalize()))
    if place := bookmark_line(item):
        lines.append(html(place))
    if item.get("rating") is not None:
        lines.append(f"Оценка: {item['rating']}/10")
    if item.get("genres"):
        lines.append(html(", ".join(item["genres"])))
    if comment := item.get("comment"):
        lines += ["", html(short(comment, COMMENT_LIMIT))]
    if item.get("url"):
        lines.append(html(item["url"]))
    return "\n".join(lines)


def media_label(media: Mapping[str, Any]) -> str:
    """
    Подпись файла: сезон и серия или глава, название и размер
    """
    size = f"({media.get('size', 0) / MEGABYTE:.0f} МБ)"
    if media.get("kind") == AUDIO_KIND:
        return f"{chapter_label(media)} {size}"
    number = ""
    if media.get("episode") is not None:
        season = media.get("season")
        number = f"S{season}E{media['episode']} " if season is not None else f"#{media['episode']} "
    name = media.get("title") or media.get("file_name") or "файл"
    return f"{number}{name} {size}"


def item_reply(item: Mapping[str, Any], navigation: bool = True) -> Reply:
    """
    Карточка позиции с кнопками прогресса, цитат, кадров, добавления и файлов

    Аудиофайлов бывают сотни, поэтому они открываются отдельным списком глав.
    """
    view = kind_view(item)
    item_id = pack_id(item["id_"])
    actions: list[Button] = []
    if view.unit is not None:
        progress = (item.get("progress") or 0) + 1
        actions.append(button(f"+1 {view.unit}", Action.PROGRESS, item_id, str(progress)))
    if quotes := item.get("quotes"):
        actions.append(button(f"💬 Цитаты ({len(quotes)})", Action.QUOTES, item_id))
    if images := item.get("images"):
        actions.append(button(f"🖼 Кадры ({len(images)})", Action.FRAMES, item_id))
    buttons: list[list[Button]] = [*listen_rows(item), *([actions] if actions else [])]
    buttons.append(
        [
            button("➕ Цитата", Action.ASK, Target.QUOTE, item_id),
            button("➕ Мысль", Action.ASK, Target.COMMENT, item_id),
            button("➕ Кадр", Action.ASK, Target.FRAME, item_id),
        ]
    )
    files = [media for media in item.get("media") or [] if media.get("kind") != AUDIO_KIND]
    buttons += [
        [button(f"📎 {media_label(media)}", Action.MEDIA, item_id, pack_id(media["id_"]))]
        for media in files[:MEDIA_BUTTONS_LIMIT]
    ]
    if navigation:
        buttons.append([button("⬅️ Что сейчас", Action.TRACKER)])
    return Reply(item_text(item), buttons)


def quotes_reply(item: Mapping[str, Any]) -> Reply:
    """
    Цитаты позиции одним сообщением
    """
    quotes = (item.get("quotes") or [])[:QUOTES_LIMIT]
    lines = [f"💬 {bold(item['title'])}"]
    for quote in quotes:
        source = f"\n<i>{html(quote['source'])}</i>" if quote.get("source") else ""
        lines += ["", f"«{html(quote['text'])}»{source}"]
    return Reply("\n".join(lines) if quotes else "Цитат пока нет")


def watch_reply(
    item: Mapping[str, Any],
    label: str,
    link: WatchLink,
    zone: ZoneInfo,
    audio: bool = False,
    buttons: Sequence[Sequence[Button]] = (),
) -> Reply:
    """
    Ссылка на просмотр или прослушивание файла, который не пролезает в Telegram
    """
    icon, verb = ("🎧", "Слушать") if audio else ("🎬", "Смотреть")
    until = link.expires_at.astimezone(zone).strftime("%d.%m %H:%M")
    return Reply(
        "\n".join(
            (
                f"{icon} {bold(item['title'])}",
                html(label),
                "",
                f'<a href="{escape(link.url, quote=True)}">▶️ {verb} с компьютера</a>',
                "",
                f"Файл больше 50 МБ, поэтому идёт ссылкой. Она действует до {until}."
                " Компьютер должен быть включён, телефон — в той же сети или в общем VPN.",
            )
        ),
        buttons,
    )
