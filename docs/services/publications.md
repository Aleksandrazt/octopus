# Publications — публикации

Заготовки постов для Telegram-канала и художественные тексты: текст с планом, картинки, цитаты,
версии текста и отметка «выложено» с записью в дневник. Раздел Web UI «Заметки и публикации»,
вкладка «Публикации»; в боте — `/posts`.

В Telegram сервис ничего не отправляет: готовый текст копируется и выкладывается вручную, а
ссылка на пост прикладывается к публикации. AI-вычитка снята, таблица `reviews` осталась только
ради старых данных.

## Место в стенде

| Параметр | Значение |
| --- | --- |
| Код | `services/publications` |
| Сервис Compose | `publications`, порт 8000 внутри сети |
| Сети | `apps`, `database` |
| Тома | `publication_files` (картинки), `secrets-publications` |
| Данные | Схема `publications`: `publications` (с тегами), `illustrations`, `quotes`, `text_versions`, `reviews` (устарела) |
| Вызывают | Gateway, Tracker (заготовки и обмен материалами), Notes, Planner, Telegram; Web UI музея |
| Вызывает | Diary (необязательно) |

## API

| Метод и путь | Результат |
| --- | --- |
| `POST /publications` | Заготовка: `title`, `text` (HTML редактора), `plan` (пункты `{text, done}`), `kind`, `tags`, `source_key`, `source_type`; с тем же `source_key` возвращает уже созданную |
| `GET /publications` | Список с картинками и цитатами; фильтры `status` (можно повторять), `kind`, `source` (`tracker`, `notes`, `none`), `source_type`, `tag`; сортировка `created_at` или `updated_at` |
| `GET`, `PATCH /publications/{id}` | Чтение и изменение `title`, `text`, `plan`, `kind`, `tags`, `status` (`draft`, `in_progress`), `post_url`; `plan` и `tags` заменяются целиком |
| `GET /publications/tags` | Теги с числом публикаций `{name, count}`, частые первыми |
| `GET /publications/source-types` | Типы источников с числом публикаций `{name, count}`, частые первыми |
| `POST /publications/source-types` | Записать типы источников: `{<id публикации>: <тип>}`, до 1000 за запрос; ответ `{changed}`. Только для сервисов, в Gateway маршрута нет |
| `POST /publications/bulk-delete` | Удаление вместе с картинками, цитатами и версиями |
| `POST /publications/existing` | Какие из переданных UUID ещё есть (для сверки у Tracker и Notes) |
| `POST /publications/{id}/publish` | «Выложено»: необязательные `post_url` и `published_on`; ответ `{diary_entry_id, diary_error}` |
| `POST /publications/{id}/diary-entry` | Записать выложенную публикацию в дневник ещё раз |
| `POST /publications/diary-links/sync` | Убрать ссылки на записи, удалённые в дневнике |
| `GET /publications/features` | Подключён ли дневник |
| `POST /publications/{id}/illustrations` | Картинка в конец альбома: `file`, необязательные `caption` и `source_key` |
| `GET /publications/illustrations/{id}/content`; `PATCH`, `DELETE /publications/illustrations/{id}` | Файл, место и подпись, удаление |
| `POST /publications/{id}/quotes`; `PATCH`, `DELETE /publications/quotes/{id}` | Цитата `text` с необязательным `source`, правка, удаление |
| `POST /publications/{id}/plan` | Пункт плана `text` в конец плана, ответ `{position}`; план полон — `409` |
| `GET`, `POST /publications/{id}/versions` | Версии текста от новых к старым; сохранить текущий текст версией |
| `POST /publications/versions/{id}/restore` | Вернуть текст версии |

## Правила

- Стадии `status`: `draft`, `in_progress`, `published`; вид `kind`: `post` или `fiction`.
- Теги как у заметок: нижний регистр, без решётки в начале и повторов, до 20 тегов по 50 символов.
  Правка одних тегов не меняет `updated_at`, поэтому не поднимает публикацию в списке.
  Отбор `source` смотрит на начало `source_key`: `none` — все, что не из трекера и не из
  заметок. Web UI по `source_key` ведёт к источнику: `/tracker?item=<id>` (у повтора
  `<id>:<N>`) открывает позицию на том разе, о котором пост, `/notes?note=<id>` — запись.
- `source_type` — тип источника со слов его сервиса: Tracker передаёт вид позиции (`movie`,
  `book`, `game` и другие) при создании заготовки и при сверке ссылок. Запись типа не меняет
  `updated_at`. У публикаций из заметок и своих типа нет.
- Создание с `source_key` идемпотентно, гонка двух запросов разбирается по нарушению
  уникальности. Источники: `tracker:<id позиции>`, `notes:<id записи>`; у картинок —
  `museum:<id изображения>` и ключи кадров трекера.
- `publish` ставит `published`, `published_at` (полдень UTC выбранной даты или текущий момент) и
  `post_url`, затем пишет в Diary запись на эту дату: заголовок, текст без разметки, ссылка и
  картинки. Отметка сохраняется до обращения к Diary: если он недоступен, публикация всё равно
  выложена, а `diary_error` объясняет причину. UUID записи хранится в публикации, поэтому повтор
  не дублирует запись, а удалённую в дневнике создаёт заново. Запись в дневник возможна только у
  выложенной публикации (`publication_policy.py`).
- У картинки в ответе есть `source_key`: по нему Tracker узнаёт кадры, пришедшие от него.
- Пункт плана дописывается под блокировкой публикации, поэтому заметки из бота и правка плана в
  Web UI не затирают друг друга.
- Версия сохраняется, только если текст непустой и отличается от последней версии. Возврат версии
  сначала сохраняет текущий текст, поэтому откат тоже можно откатить.
- Пределы: текст до 200 000 символов, цитата до 5000, план до 200 пунктов по 1000 символов, ссылка
  до 2048, картинка до `MAX_ILLUSTRATION_BYTES`. Повторы картинок по содержимому не проверяются.

## Настройки

| Переменная | По умолчанию | Назначение |
| --- | --- | --- |
| `DIARY_URL` | `http://diary:8000` | Связь с дневником; пусто — выключена |
| `MAX_ILLUSTRATION_BYTES` | 20 МиБ | Предел картинки; не меньше `MAX_IMAGE_BYTES` трекера, иначе его большие кадры не попадут в заготовку |
| `FILES_DIR` | `/var/lib/octopus/files` | Каталог файлов |

## Тесты

`tests/test_publications.py`, `tests/test_post_html.py`, бот — `tests/test_telegram_publications.py`.
