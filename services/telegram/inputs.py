"""
Добавление из разделов: кнопка «Добавить» начинает ожидание, следующее сообщение
кладётся в выбранную цель — раздел, заметку, цитату, мысль или кадр позиции, работу
музея, назначение врача, картинку или цитату публикации, папку мудбордов;
альбом ложится в одну цель целиком
"""

from collections.abc import Callable, Mapping
from dataclasses import replace
from datetime import date
from typing import Final

from services.telegram.albums import Albums, AlbumSink, MediaInput, SinkKind
from services.telegram.callbacks import (
    Action,
    Callback,
    CallbackError,
    pack_day,
    pack_id,
    unpack_day,
    unpack_id,
    unpack_place,
)
from services.telegram.capture import Destination
from services.telegram.capture_views import saved_reply
from services.telegram.contracts import (
    Button,
    DestinationHandler,
    Diary,
    Messenger,
    Notes,
    PlanAdded,
    Publications,
    Reply,
    Saved,
    SectionUnavailableError,
    Tracker,
)
from services.telegram.destinations import PhotoDestination
from services.telegram.moodboard_inputs import MOODBOARDS_NO_VIDEO, MoodboardInputs
from services.telegram.moodboard_views import (
    FOLDER_GONE,
    PHOTO_BUTTON,
    skipped_videos,
    unpack_folder,
)
from services.telegram.notes_views import hashtags, note_reply
from services.telegram.pending import Expect, Pending, PendingInputs, Target
from services.telegram.publication_views import publication_title, split_quote
from services.telegram.section_views import CANCEL_BUTTON, prompt_reply
from services.telegram.sections import SectionKey, Sections, require
from services.telegram.text import bold, html, short

SECTION_OFF: Final = "Этот раздел не подключён к боту"
# Разделы, где запись кладут в место, выбранное кнопкой: сервис планов или багов
PLACE_DESTINATIONS: Final = frozenset({Destination.ROADMAP, Destination.BUG})
ITEM_GONE: Final = "Позиции больше нет в трекере"
CANCELLED: Final = "Отменено"
OPEN_CARD: Final = "Открыть карточку"
PHOTO_TITLE: Final = "📷 Фото"
VIDEO_TITLE: Final = "🎬 Видео"
TITLE_PREVIEW: Final = 60
# Мысли в комментарии позиции отделяются пустой строкой
COMMENT_SEPARATOR: Final = "\n\n"
WANT_PHOTO: Final = "Жду фото: пришли картинку или нажми «✖️ Отмена»"
FRAME_NO_VIDEO: Final = "Кадр — это фото, видео сюда не добавить. Пришли фото или нажми «✖️ Отмена»"
TOO_BIG: Final = (
    "Файл больше 20 МБ: Telegram не отдаёт боту такие файлы. Загрузи его через приложение."
)
ENTRY_GONE: Final = "Записи дневника больше нет: пришли файл ещё раз"
WANT_TEXT: Final = "Жду текст: напиши его или нажми «✖️ Отмена»"
PHOTO_WHERE: Final = "📷 Куда положить фото?"
PHOTO_NOWHERE: Final = (
    "📷 Фото можно добавить кадром в карточке трекера («➕ Кадр»), работой в музей,"
    " мудбордом или назначением врача, а фото и видео — записью дневника."
    " Альбом ложится в одно место целиком."
)
DIARY_PHOTO_BUTTON: Final = "📔 В дневник за сегодня"
DIARY_PROMPT: Final = "текст, фото, видео или альбом с подписью"
# Чем бот ждёт название записи для фото, присланных без подписи
TITLE_TARGETS: Final[Mapping[Destination, Target]] = {
    Destination.ARTWORK: Target.ARTWORK_TITLE,
    Destination.PRESCRIPTION: Target.PRESCRIPTION_TITLE,
}
TITLED_DESTINATIONS: Final[Mapping[str, Destination]] = {
    target: key for key, target in TITLE_TARGETS.items()
}
PHOTO_GONE: Final = "Фото уже не найти: пришли его ещё раз"
POST_GONE: Final = "Публикации больше нет"
OPEN_POST: Final = "Открыть публикацию"
# Совпадает с PLAN_POINT_LIMIT в services/publications/schema/publication.py (сверяет тест)
PLAN_NOTE_LIMIT: Final = 1000
PLAN_NOTE_TOO_LONG: Final = f"Заметка длиннее {PLAN_NOTE_LIMIT} знаков: сократи её и пришли ещё раз"
PLAN_FULL: Final = "В плане публикации больше нет места: убери лишние пункты в приложении"
PLAN_REFUSAL_REPLIES: Final[Mapping[PlanAdded, str]] = {
    PlanAdded.GONE: POST_GONE,
    PlanAdded.FULL: PLAN_FULL,
}
# Цели, которые добавляют что-то к публикации: картинку, цитату или заметку
POST_TARGETS: Final = (Target.ILLUSTRATION, Target.POST_QUOTE, Target.POST_NOTE)
ILLUSTRATION_NO_VIDEO: Final = (
    "Картинка — это фото, видео сюда не добавить. Пришли фото или нажми «✖️ Отмена»"
)


class InputFlow:
    """
    Ведёт добавление из разделов: просьба прислать ввод, приём текста и фото, отмена
    """

    def __init__(
        self,
        messenger: Messenger,
        inputs: PendingInputs,
        destinations: Mapping[Destination, DestinationHandler],
        today: Callable[[], date],
        sections: Sections,
    ) -> None:
        """
        Запомнить отправку, ожидания, разделы быстрой записи, сегодняшнюю дату и разделы
        """
        self._messenger = messenger
        self._inputs = inputs
        self._destinations = destinations
        self._today = today
        self._sections = sections
        self._albums = Albums()
        self._moodboards = MoodboardInputs(messenger, sections.moodboards)
        # Текст к публикации: цитата или заметка-пункт плана
        self._post_text_adders = {
            Target.POST_QUOTE: self._add_post_quote,
            Target.POST_NOTE: self._add_post_note,
        }

    def current(self, chat_id: int) -> Pending | None:
        """
        Что бот сейчас ждёт в чате
        """
        return self._inputs.current(chat_id)

    def forget(self, chat_id: int) -> None:
        """
        Перестать ждать: пользователь ушёл в другой раздел или выполнил команду
        """
        self._inputs.clear(chat_id)

    async def ask(self, chat_id: int, callback: Callback) -> Reply:
        """
        Начать ждать ввод для цели кнопки и вернуть просьбу его прислать
        """
        target, args = callback.arg(0), callback.args[1:]
        if target in (Target.QUOTE, Target.COMMENT, Target.FRAME):
            return await self._ask_item(chat_id, Target(target), unpack_id(callback.arg(1)))
        if target in POST_TARGETS:
            return await self._ask_post(chat_id, Target(target), unpack_id(callback.arg(1)))
        if target == Target.MOODBOARD:
            return await self._ask_moodboard(chat_id, callback.arg(1))
        if target == Target.NOTE:
            self._notes()
            self._inputs.expect(chat_id, Pending(Target.NOTE))
            return prompt_reply("Заметка: пришли текст следующим сообщением.")
        key, handler = self.handler(target)
        if key in PLACE_DESTINATIONS and not args:
            raise CallbackError("Для пункта плана нужен сервис")
        place = self._place(key, args)
        media = self._media_prompt(key, handler)
        expect = Expect.TEXT_OR_PHOTO if media else Expect.TEXT
        self._inputs.expect(chat_id, Pending(key.value, (place,) if place else (), expect))
        return prompt_reply(
            f"{html(handler.label)}: пришли {media or 'текст'} следующим сообщением."
        )

    @staticmethod
    def _place(key: Destination, args: tuple[str, ...]) -> str | None:
        """
        Место из кнопки, проверенное сразу: раздел планов или день плана

        Испорченная кнопка отвечает «устарела» при нажатии, а не молчит на следующем
        сообщении.
        """
        if key in PLACE_DESTINATIONS:
            return unpack_place(args[0])
        if key is Destination.DAY and args:
            return pack_day(unpack_day(args[0]))
        return None

    async def _ask_item(self, chat_id: int, target: Target, item_id: str) -> Reply:
        """
        Ждать цитату, мысль или кадр для позиции трекера
        """
        item = await self._tracker().item(item_id)
        if item is None:
            raise SectionUnavailableError(ITEM_GONE)
        expect = Expect.PHOTO if target is Target.FRAME else Expect.TEXT
        self._inputs.expect(chat_id, Pending(target.value, (item_id,), expect))
        title = bold(short(item["title"], TITLE_PREVIEW))
        prompts = {
            Target.QUOTE: f"Цитата к {title}: пришли текст следующим сообщением.",
            Target.COMMENT: f"Мысль к {title}: пришли текст, она допишется в комментарий.",
            Target.FRAME: (
                f"Кадр к {title}: пришли фото или альбом, подпись станет подписью кадра."
            ),
        }
        return prompt_reply(prompts[target])

    async def _ask_post(self, chat_id: int, target: Target, publication_id: str) -> Reply:
        """
        Ждать картинку, цитату или заметку для публикации
        """
        publication = await self._publications().publication(publication_id)
        if publication is None:
            raise SectionUnavailableError(POST_GONE)
        expect = Expect.PHOTO if target is Target.ILLUSTRATION else Expect.TEXT
        self._inputs.expect(chat_id, Pending(target.value, (publication_id,), expect))
        title = bold(short(publication_title(publication), TITLE_PREVIEW))
        prompts = {
            Target.ILLUSTRATION: (
                f"Картинка к {title}: пришли фото или альбом, подпись станет подписью картинки."
            ),
            Target.POST_QUOTE: (
                f"Цитата к {title}: пришли текст. Источник можно дописать последней строкой"
                " после тире: «— Толстой»."
            ),
            Target.POST_NOTE: (
                f"Заметка к {title}: пришли текст, он станет пунктом плана публикации."
            ),
        }
        return prompt_reply(prompts[target])

    async def _ask_moodboard(self, chat_id: int, packed_folder: str) -> Reply:
        """
        Ждать фото для папки мудбордов
        """
        prompt = await self._moodboards.prompt(unpack_folder(packed_folder))
        if prompt is None:
            raise SectionUnavailableError(FOLDER_GONE)
        self._inputs.expect(chat_id, Pending(Target.MOODBOARD, (packed_folder,), Expect.PHOTO))
        return prompt

    async def cancel(self, chat_id: int) -> Reply:
        """
        Перестать ждать ввод
        """
        self._inputs.clear(chat_id)
        return Reply(f"✖️ {CANCELLED}")

    async def take_text(self, token: str, chat_id: int, pending: Pending, text: str) -> Reply:
        """
        Положить текст в цель ожидания; фото-цель продолжает ждать
        """
        if not pending.accepts_text():
            return Reply(WANT_PHOTO)
        self._inputs.clear(chat_id)
        target = pending.target
        if (titled := TITLED_DESTINATIONS.get(target)) is not None:
            _, group, *packed = pending.args
            return await self._save_photos(token, chat_id, titled, stashed(group, packed), text)
        if target == Target.NOTE:
            notes = self._notes()
            note = await notes.note(await notes.create(text, hashtags(text)))
            return note_reply(note, "📝 Заметка сохранена") if note else Reply("📝 Сохранено")
        if target == Target.QUOTE:
            return await self._add_quote(pending.args[0], text)
        if target == Target.COMMENT:
            return await self._add_comment(pending.args[0], text)
        if (add := self._post_text_adders.get(target)) is not None:
            return await add(pending.args[0], text)
        key, handler = self.handler(target)
        place = pending.args[0] if pending.args else None
        return saved_reply(key, handler, await handler.save(text, place))

    async def take_media(self, token: str, chat_id: int, media: MediaInput) -> Reply | None:
        """
        Положить фото или видео в цель; остальные файлы альбома идут туда же молча

        Без подходящей цели бот спрашивает, куда положить файл. None — отвечать не нужно.
        """
        if media.too_big():
            return Reply(TOO_BIG)
        if (sink := self._albums.sink(chat_id, media)) is not None:
            return await self._album_more(token, chat_id, sink, media)
        pending = self._inputs.current(chat_id)
        if pending is not None and pending.target != Target.PHOTO:
            return await self._media_for(token, chat_id, pending, media)
        return self._stash(chat_id, media)

    async def photo_to_diary(self, token: str, chat_id: int) -> Reply:
        """
        Положить в дневник одной записью файлы, присланные без цели
        """
        pending = self._inputs.current(chat_id)
        if pending is None or pending.target != Target.PHOTO:
            return Reply(PHOTO_GONE)
        self._inputs.clear(chat_id)
        caption, group, *packed = pending.args
        return await self._diary_media(token, chat_id, stashed(group, packed), caption or None)

    async def photo_to(self, token: str, chat_id: int, key: Destination) -> Reply:
        """
        Положить в раздел с фотографиями одной записью фото, присланные без цели; без
        подписи бот спросит название
        """
        pending = self._inputs.current(chat_id)
        if pending is None or pending.target != Target.PHOTO:
            return Reply(PHOTO_GONE)
        self._inputs.clear(chat_id)
        caption, group, *packed = pending.args
        files = stashed(group, packed)
        return await self._photo_media(token, chat_id, key, files, caption or None)

    async def choose_moodboard_folder(self, token: str, chat_id: int) -> Reply:
        """
        Спросить папку мудбордов для фото без цели; если папок нет — положить их без папки
        """
        pending = self._inputs.current(chat_id)
        if pending is None or pending.target != Target.PHOTO:
            return Reply(PHOTO_GONE)
        return await self._moodboards.choice() or await self.photo_to_moodboards(
            token, chat_id, None
        )

    async def photo_to_moodboards(self, token: str, chat_id: int, folder_id: str | None) -> Reply:
        """
        Положить фото без цели в папку мудбордов

        Фото забываются только после сохранения: при сбое ту же кнопку можно нажать снова.
        """
        pending = self._inputs.current(chat_id)
        if pending is None or pending.target != Target.PHOTO:
            return Reply(PHOTO_GONE)
        caption, group, *packed = pending.args
        files = stashed(group, packed)
        photos = [item for item in files if not item.video]
        if not photos:
            return Reply(MOODBOARDS_NO_VIDEO)
        reply, sink = await self._moodboards.save(token, photos, caption or None, folder_id)
        if sink is not None:
            if skipped := len(files) - len(photos):
                reply = replace(reply, text=f"{reply.text}\n{skipped_videos(skipped)}")
            self._inputs.clear(chat_id)
            self._albums.remember(chat_id, replace(photos[0], group=group or None), sink)
        return reply

    def handler(self, code: str) -> tuple[Destination, DestinationHandler]:
        """
        Раздел по коду; неизвестный код — устаревшая кнопка, ненастроенный — отказ
        """
        try:
            key = Destination(code)
        except ValueError as error:
            raise CallbackError("Неизвестный раздел") from error
        if (handler := self._destinations.get(key)) is None:
            raise SectionUnavailableError(SECTION_OFF)
        return key, handler

    async def _add_quote(self, item_id: str, text: str) -> Reply:
        """
        Добавить цитату к позиции
        """
        tracker = self._tracker()
        item = await tracker.item(item_id)
        if item is None or not await tracker.add_quote(item_id, text):
            return Reply(ITEM_GONE)
        return self._item_done(item_id, f"💬 Цитата добавлена к {bold(item['title'])}")

    async def _add_comment(self, item_id: str, text: str) -> Reply:
        """
        Дописать мысль в комментарий позиции
        """
        tracker = self._tracker()
        item = await tracker.item(item_id)
        if item is None:
            return Reply(ITEM_GONE)
        comment = COMMENT_SEPARATOR.join(part for part in (item.get("comment"), text) if part)
        if not await tracker.update(item_id, {"comment": comment}):
            return Reply(ITEM_GONE)
        return self._item_done(item_id, f"📝 Мысль записана к {bold(item['title'])}")

    async def _media_for(
        self, token: str, chat_id: int, pending: Pending, media: MediaInput
    ) -> Reply | None:
        """
        Первый файл для цели ожидания: кадр позиции или запись дневника
        """
        if not pending.accepts_photo():
            self._albums.remember(chat_id, media, AlbumSink(SinkKind.SKIP))
            return Reply(WANT_TEXT)
        if pending.target == Target.ILLUSTRATION:
            if media.video:
                return Reply(ILLUSTRATION_NO_VIDEO)
            self._inputs.clear(chat_id)
            publication_id = pending.args[0]
            sink = AlbumSink(SinkKind.ILLUSTRATION, publication_id)
            self._albums.remember(chat_id, media, sink)
            return await self._add_illustration(token, publication_id, media)
        if pending.target == Target.MOODBOARD:
            if media.video:
                return Reply(MOODBOARDS_NO_VIDEO)
            folder_id = unpack_folder(pending.args[0])
            reply, sink = await self._moodboards.save(token, [media], media.caption, folder_id)
            if sink is None:
                # Папку удалили: фото ждёт выбора другой
                self._stash(chat_id, media)
                return reply
            self._inputs.clear(chat_id)
            self._albums.remember(chat_id, media, sink)
            return reply
        if pending.target == Target.FRAME:
            if media.video:
                return Reply(FRAME_NO_VIDEO)
            self._inputs.clear(chat_id)
            item_id = pending.args[0]
            self._albums.remember(chat_id, media, AlbumSink(SinkKind.FRAME, item_id))
            return await self._add_frame(token, item_id, media)
        key, handler = self.handler(pending.target)
        photos_only = isinstance(handler, PhotoDestination)
        if photos_only and media.video:
            self._albums.remember(chat_id, media, AlbumSink(SinkKind.SKIP))
            return Reply(handler.no_video)
        self._inputs.clear(chat_id)
        if photos_only:
            return await self._photo_media(token, chat_id, key, [media], media.caption)
        return await self._diary_media(token, chat_id, [media], media.caption)

    def _stash(self, chat_id: int, media: MediaInput) -> Reply:
        """
        Файл без цели: запомнить его и спросить, куда положить
        """
        buttons = [
            [Button(handler.photo_button, Callback(handler.photo_action).pack())]
            for handler in self._destinations.values()
            if isinstance(handler, PhotoDestination)
        ]
        if self._moodboards.connected:
            data = Callback(Action.PHOTO_MOODBOARD).pack()
            buttons.append([Button(PHOTO_BUTTON, data)])
        if Destination.DIARY in self._destinations:
            buttons.insert(0, [Button(DIARY_PHOTO_BUTTON, Callback(Action.PHOTO_DIARY).pack())])
        if not buttons:
            return Reply(PHOTO_NOWHERE)
        args = (media.caption or "", media.group or "", media.packed())
        self._inputs.expect(chat_id, Pending(Target.PHOTO, args, Expect.PHOTO))
        self._albums.remember(chat_id, media, AlbumSink(SinkKind.STASH))
        buttons.append([Button(CANCEL_BUTTON, Callback(Action.CANCEL).pack())])
        return Reply(f"{PHOTO_WHERE}\n\n{html(PHOTO_NOWHERE)}", buttons)

    async def _album_more(
        self, token: str, chat_id: int, sink: AlbumSink, media: MediaInput
    ) -> Reply | None:
        """
        Следующий файл альбома: туда же, куда ушёл первый
        """
        more = {
            SinkKind.DIARY: self._more_diary,
            SinkKind.FRAME: self._more_frame,
            SinkKind.PHOTOS: self._more_photos,
            SinkKind.ILLUSTRATION: self._more_illustration,
            SinkKind.MOODBOARD: self._more_moodboards,
            SinkKind.STASH: self._more_stash,
            SinkKind.SKIP: self._more_skip,
        }
        return await more[sink.kind](token, chat_id, sink, media)

    async def _more_diary(
        self, token: str, chat_id: int, sink: AlbumSink, media: MediaInput
    ) -> Reply | None:
        """
        Добавить файл альбома в запись дневника, созданную первым файлом
        """
        diary = self._diary()
        content, content_type = await self._messenger.download(token, media.file_id)
        if not await diary.attach(sink.record_id, content, content_type, None):
            return Reply(ENTRY_GONE)
        return None

    async def _more_frame(
        self, token: str, chat_id: int, sink: AlbumSink, media: MediaInput
    ) -> Reply | None:
        """
        Добавить фото альбома кадром; видео в кадры не идут
        """
        if media.video:
            return None
        tracker = self._tracker()
        content, content_type = await self._messenger.download(token, media.file_id)
        if not await tracker.add_image(sink.record_id, content, content_type, media.caption):
            return Reply(ITEM_GONE)
        return None

    async def _more_stash(
        self, token: str, chat_id: int, sink: AlbumSink, media: MediaInput
    ) -> Reply | None:
        """
        Добавить файл альбома к файлам, ждущим выбора; если выбор уже сделан, спросить заново
        """
        pending = self._inputs.current(chat_id)
        if pending is None or pending.target not in (Target.PHOTO, *TITLED_DESTINATIONS):
            return self._stash(chat_id, media)
        caption, group, *packed = pending.args
        args = (caption or media.caption or "", group, *packed, media.packed())
        self._inputs.expect(chat_id, replace(pending, args=args))
        return None

    async def _more_photos(
        self, token: str, chat_id: int, sink: AlbumSink, media: MediaInput
    ) -> Reply | None:
        """
        Добавить фото альбома в запись, созданную первым файлом; видео пропускаются
        """
        if media.video:
            return None
        handler = self._photo_handler(Destination(sink.section))
        content, content_type = await self._messenger.download(token, media.file_id)
        if not await handler.add_photo(sink.record_id, content, content_type):
            return Reply(handler.gone)
        return None

    async def _more_illustration(
        self, token: str, chat_id: int, sink: AlbumSink, media: MediaInput
    ) -> Reply | None:
        """
        Добавить фото альбома картинкой публикации; видео пропускаются
        """
        if media.video:
            return None
        publications = self._publications()
        content, content_type = await self._messenger.download(token, media.file_id)
        if not await publications.add_illustration(
            sink.record_id, content, content_type, media.caption
        ):
            return Reply(POST_GONE)
        return None

    async def _more_moodboards(
        self, token: str, chat_id: int, sink: AlbumSink, media: MediaInput
    ) -> Reply | None:
        """
        Положить фото альбома отдельным мудбордом в ту же папку
        """
        return await self._moodboards.more(token, sink, media)

    async def _more_skip(
        self, token: str, chat_id: int, sink: AlbumSink, media: MediaInput
    ) -> Reply | None:
        """
        Пропустить файл альбома: бот ждал текст и уже сказал об этом
        """
        return None

    async def _add_frame(self, token: str, item_id: str, media: MediaInput) -> Reply:
        """
        Скачать фото из Telegram и прикрепить кадром к позиции
        """
        tracker = self._tracker()
        item = await tracker.item(item_id)
        if item is None:
            return Reply(ITEM_GONE)
        content, content_type = await self._messenger.download(token, media.file_id)
        if not await tracker.add_image(item_id, content, content_type, media.caption):
            return Reply(ITEM_GONE)
        return self._item_done(item_id, f"🖼 Кадр добавлен к {bold(item['title'])}")

    async def _add_illustration(self, token: str, publication_id: str, media: MediaInput) -> Reply:
        """
        Скачать фото из Telegram и добавить картинкой в публикацию
        """
        publications = self._publications()
        publication = await publications.publication(publication_id)
        if publication is None:
            return Reply(POST_GONE)
        content, content_type = await self._messenger.download(token, media.file_id)
        if not await publications.add_illustration(
            publication_id, content, content_type, media.caption
        ):
            return Reply(POST_GONE)
        title = bold(publication_title(publication))
        return self._post_done(publication_id, f"🖼 Картинка добавлена к {title}")

    async def _add_post_quote(self, publication_id: str, text: str) -> Reply:
        """
        Добавить цитату к публикации; последняя строка после тире — источник
        """
        publications = self._publications()
        publication = await publications.publication(publication_id)
        quote, source = split_quote(text)
        if publication is None or not await publications.add_quote(publication_id, quote, source):
            return Reply(POST_GONE)
        title = bold(publication_title(publication))
        return self._post_done(publication_id, f"💬 Цитата добавлена к {title}")

    async def _add_post_note(self, publication_id: str, text: str) -> Reply:
        """
        Дописать заметку пунктом в план публикации
        """
        note = text.strip()
        if len(note) > PLAN_NOTE_LIMIT:
            return Reply(PLAN_NOTE_TOO_LONG)
        publications = self._publications()
        publication = await publications.publication(publication_id)
        if publication is None:
            return Reply(POST_GONE)
        added = await publications.add_plan_point(publication_id, note)
        if added is not PlanAdded.ADDED:
            return Reply(PLAN_REFUSAL_REPLIES[added])
        title = bold(publication_title(publication))
        return self._post_done(publication_id, f"📝 Заметка добавлена в план {title}")

    async def _diary_media(
        self, token: str, chat_id: int, files: list[MediaInput], caption: str | None
    ) -> Reply:
        """
        Запись дневника за сегодня с подписью и файлами; остальные файлы альбома
        добавятся в неё же. Если файл не прикрепился, запись удаляется
        """
        key, handler = self.handler(Destination.DIARY)
        diary = self._diary()
        downloads = [await self._messenger.download(token, item.file_id) for item in files]
        entry_id = await diary.add(self._today(), caption or "")
        try:
            for content, content_type in downloads:
                await diary.attach(entry_id, content, content_type, None)
        except SectionUnavailableError:
            # Запись без файлов не нужна: повторная отправка создаст её заново
            await diary.delete(entry_id)
            raise
        self._albums.remember(chat_id, files[0], AlbumSink(SinkKind.DIARY, entry_id))
        empty = VIDEO_TITLE if all(item.video for item in files) else PHOTO_TITLE
        title = short(caption, TITLE_PREVIEW) if caption else empty
        return saved_reply(key, handler, Saved(entry_id, title))

    async def _photo_media(
        self,
        token: str,
        chat_id: int,
        key: Destination,
        files: list[MediaInput],
        caption: str | None,
    ) -> Reply:
        """
        Запись раздела из фото: с подписью — сразу, без подписи — после названия

        Пока бот ждёт название, остальные фото альбома копятся вместе с первым.
        """
        handler = self._photo_handler(key)
        photos = [item for item in files if not item.video]
        if not photos:
            return Reply(handler.no_video)
        if caption:
            return await self._save_photos(token, chat_id, key, photos, caption)
        group = photos[0].group or ""
        args = ("", group, *(item.packed() for item in photos))
        self._inputs.expect(chat_id, Pending(TITLE_TARGETS[key], args, Expect.TEXT))
        self._albums.remember(chat_id, photos[0], AlbumSink(SinkKind.STASH))
        return prompt_reply(handler.title_prompt)

    async def _save_photos(
        self, token: str, chat_id: int, key: Destination, files: list[MediaInput], text: str
    ) -> Reply:
        """
        Скачать фото и создать из них запись; остальные фото альбома добавятся в неё же
        """
        handler = self._photo_handler(key)
        photos = [item for item in files if not item.video]
        downloads = [await self._messenger.download(token, item.file_id) for item in photos]
        saved = await handler.save_photos(text, downloads)
        if photos:
            sink = AlbumSink(SinkKind.PHOTOS, saved.record_id, key.value)
            self._albums.remember(chat_id, photos[0], sink)
        return saved_reply(key, handler, saved)

    @staticmethod
    def _item_done(item_id: str, text: str) -> Reply:
        """
        Итог добавления к позиции с кнопкой её карточки
        """
        card = Callback(Action.ITEM, (pack_id(item_id),)).pack()
        return Reply(text, [[Button(OPEN_CARD, card)]])

    @staticmethod
    def _post_done(publication_id: str, text: str) -> Reply:
        """
        Итог добавления к публикации с кнопкой её карточки
        """
        card = Callback(Action.POST, (pack_id(publication_id),)).pack()
        return Reply(text, [[Button(OPEN_POST, card)]])

    @staticmethod
    def _media_prompt(key: Destination, handler: DestinationHandler) -> str | None:
        """
        Что можно прислать разделу, который принимает фото; None — раздел ждёт только текст
        """
        if isinstance(handler, PhotoDestination):
            return handler.media_prompt
        return DIARY_PROMPT if key is Destination.DIARY else None

    def _photo_handler(self, key: Destination) -> PhotoDestination:
        """
        Раздел с фотографиями по коду или понятный отказ
        """
        _, handler = self.handler(key)
        if not isinstance(handler, PhotoDestination):
            raise CallbackError("Раздел не принимает фото")
        return handler

    def _notes(self) -> Notes:
        """
        Заметки или понятный отказ
        """
        return require(self._sections.notes, SectionKey.NOTES)

    def _tracker(self) -> Tracker:
        """
        Трекер или понятный отказ
        """
        return require(self._sections.tracker, SectionKey.TRACKER)

    def _diary(self) -> Diary:
        """
        Дневник или понятный отказ
        """
        return require(self._sections.diary, SectionKey.DIARY)

    def _publications(self) -> Publications:
        """
        Публикации или понятный отказ
        """
        return require(self._sections.publications, SectionKey.PUBLICATIONS)


def stashed(group: str, packed: list[str]) -> list[MediaInput]:
    """
    Файлы из ожидания; первому возвращается альбом, чтобы остальные файлы легли туда же
    """
    files = [MediaInput.unpack(item) for item in packed]
    if files:
        files[0] = replace(files[0], group=group or None)
    return files
