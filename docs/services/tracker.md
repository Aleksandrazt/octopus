# Tracker — трекер

Фильмы, сериалы, аниме, мультфильмы, игры, книги и плейлисты YouTube: статусы, оценки, прогресс,
кадры и цитаты, видео и книги с компьютера со встроенным проигрывателем, импорт LiveLib, топ
авторов, запись в дневник и заготовка поста. Раздел Web UI «Трекер», в боте — `/tracker`.

## Место в стенде

| Параметр | Значение |
| --- | --- |
| Код | `services/tracker` |
| Сервис Compose | `tracker`, порт 8000 внутри сети; образ с `ffmpeg` |
| Сети | `apps`, `database`, `watch` (общая с `telegram-watch`) |
| Тома | `tracker_files` (кадры, входит в копию), `tracker_media` или папка `TRACKER_MEDIA_DIR` (видео и книги, в копию и экспорт не входит), `secrets-tracker` |
| Ресурсы | `TRACKER_MEM_LIMIT=4g`, `TRACKER_CPUS=2`, `TRACKER_PIDS_LIMIT=512` |
| Данные | Схема `tracker`: `items`, `images`, `quotes`, `media_files` |
| Вызывают | Gateway, Planner, Telegram, `telegram-watch` |
| Вызывает | Diary, Publications (оба необязательны) |

## API

| Метод и путь | Результат |
| --- | --- |
| `POST /tracker/items` | Позиция, обязательны `kind` и `title` |
| `GET /tracker/items` | Фильтры `kind`, `status` (можно повторять), `genre`, `creator`, `search`; сортировка `title`, `created_at`, `updated_at`, `rating`, `creator`, `finished_at` |
| `GET`, `PATCH /tracker/items/{id}` | Позиция с кадрами, цитатами и файлами; частичное изменение |
| `POST /tracker/items/bulk-delete` | Удаление вместе с файлами; записи в дневнике остаются |
| `POST /tracker/items/{id}/images` | Кадр: multipart `file` и `caption`, JPEG, PNG, GIF или WebP |
| `GET /tracker/images/{id}/content`; `PATCH`, `DELETE /tracker/images/{id}` | Файл, подпись и место, удаление |
| `POST /tracker/items/{id}/quotes`; `PATCH`, `DELETE /tracker/quotes/{id}` | Цитата `text` (до 5000) и `source` (до 300), правка, удаление |
| `POST /tracker/items/{id}/media?name=` | Видео или книга: тело запроса потоком (не multipart) |
| `PATCH`, `DELETE /tracker/media/{id}` | Название, сезон и серия, основная озвучка, субтитры по умолчанию; удаление |
| `GET /tracker/media/{id}/content` | Исходный файл, с `Range` |
| `GET /tracker/media/{id}/stream` | Версия для браузера, с `Range` |
| `GET /tracker/media/{id}/subtitles/{stream}` | Субтитры в WebVTT |
| `POST /tracker/items/{id}/diary-entry` | Запись о завершённой позиции в дневнике |
| `POST /tracker/quotes/{id}/diary-entry` | Цитата отдельной записью типа «Цитата» за сегодня |
| `POST /tracker/diary-links/sync` | Убрать ссылки на записи, удалённые в дневнике: `{"cleared": N}` |
| `POST /tracker/items/{id}/publication-draft` | Заготовка поста о позиции в Publications |
| `POST /tracker/publication-links/sync` | Убрать ссылки на удалённые заготовки |
| `GET /tracker/features` | `{"diary": bool, "publications": bool}` |
| `POST /tracker/import/livelib` | Импорт HTML-выгрузки полки «Прочитано», поле `file`; ответ `{created, skipped}` |
| `GET /tracker/creators` | Все авторы для подсказок в форме: `kind` (можно повторять); частые первыми, затем по алфавиту |
| `GET /tracker/creators/top` | Топ авторов: `kind` (можно повторять), `threshold` (0–50, по умолчанию 3), `limit` до 100 |

## Правила

- Виды `kind`: `movie`, `series`, `anime`, `cartoon`, `game`, `book`, `playlist`; многосерийные —
  `series`, `anime`, `cartoon`, `playlist`. Статусы: `planned`, `in_progress`, `completed`,
  `dropped`. Оценка — от 1 до 10.
- `creator` — режиссёр, студия, разработчик, автор или канал. `season`, `progress` и
  `progress_total` — сезон и серия, страницы или ролики.
- Даты (`status_policy.py`): переход в `in_progress` без даты начала ставит сегодняшнюю;
  `completed` или `dropped` без даты окончания — сегодняшнюю; другие статусы её очищают.
- При сортировке по `creator` позиции без автора идут в конце.
- **Топ** — байесовское среднее `(v·R + m·C) / (v + m)`: `R` — средняя оценка автора, `v` — число
  его оценённых работ, `C` — средняя по всем работам выбранных видов, `m` — `threshold`.
- **Повторы файлов.** Кадры и файлы одной позиции проверяются по SHA-256; повтор получает `200` с
  `"duplicate": true`. Хеши старых кадров досчитываются после запуска.
- **Видео.** Формат определяется по сигнатуре. MP4 и WebM играют как есть; MKV, AVI, не первая
  озвучка, AC3 или DTS перепаковываются или перекодируются ffmpeg в фоне в MP4 (H.264 и AAC),
  текстовые субтитры переводятся в WebVTT. Состояние подготовки: `ready`, `preparing`, `failed`.
  ffmpeg запускается со списком разрешённых протоколов и форматов. Сезон и серия берутся из имени
  файла (`S01E03`, `1x05`, «2 сезон 14 серия», `- 05`, `[05]`), файл без номера становится
  следующей серией последнего сезона.
- **Дневник.** Запись о позиции создаётся на дату окончания: заголовок вида «Прочитала книгу
  «…»», сведения, оценка, мысли и все кадры. UUID записи хранится в `diary_entry_id`, повтор
  возвращает ту же запись и догружает кадры; удалённую в дневнике создаёт заново. Незавершённая
  позиция — `409`, Diary не подключён или недоступен — `503`. Цитата пишется записью типа с
  `display: quote` и полями `author` и `source`; если такого типа нет — обычной записью.
- **Публикации.** Заготовка: заголовок — название, первый абзац — сведения и оценка, дальше мысли,
  кадры и цитаты. Ключ источника `tracker:<id позиции>`, id хранится в `publication_id`; повтор
  возвращает ту же заготовку и кадры заново не переносит. Непринятые кадры и цитаты пропускаются.
- **LiveLib.** Импорт в дневник не пишет: звёзды удваиваются, месяц полки становится датой
  окончания, повторный импорт пропускает книги по ключу `livelib:<id>`. Поле `imported` отмечает
  такие позиции.

## Настройки

| Переменная | По умолчанию | Назначение |
| --- | --- | --- |
| `DIARY_URL` | `http://diary:8000` | Связь с дневником; пусто — выключена |
| `PUBLICATIONS_URL` | `http://publications:8000` | Связь с публикациями; пусто — выключена |
| `MAX_IMAGE_BYTES` | 20 МиБ | Предел кадра |
| `MAX_IMPORT_BYTES` | 20 МиБ | Предел файла LiveLib |
| `MAX_VIDEO_BYTES` | 100 ГиБ | Предел видео |
| `MAX_DOCUMENT_BYTES` | 1 ГиБ | Предел книги |
| `FFPROBE_SECONDS`, `FFMPEG_SECONDS` | 120, 21600 | Таймауты анализа и подготовки видео |
| `FILES_DIR`, `MEDIA_DIR` | `/var/lib/octopus/files`, `/var/lib/octopus/media` | Каталоги файлов |
| `TRACKER_MEDIA_DIR` (корневой `.env`) | том `tracker_media` | Папка хоста для видео и книг |

## Тесты

`tests/test_tracker.py`, `tests/test_tracker_media.py`, `tests/test_telegram_watch.py`,
`tests/test_file_responses.py`.
