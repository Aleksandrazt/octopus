# Planner — план дня

Собирает день из событий календаря iCloud, своих дел, повторений регулярных дел и заготовок
«Мои» и предлагает готовые дела из других разделов. Раздел Web UI «План дня», в боте — `/today`,
`/tomorrow`, `/add`.

## Место в стенде

| Параметр | Значение |
| --- | --- |
| Код | `services/planner` |
| Сервис Compose | `planner`, порт 8000 внутри сети |
| Сети | `apps`, `secrets-access`, `database`, `planner-outside` (выход в iCloud) |
| Тома | `secrets-planner` (пароль роли, токен Credentials) |
| Данные | Схема `planner`: `items`, `routines`, `routine_skips`, `templates`, `calendar_days` |
| Вызывают | Gateway, Telegram |
| Вызывает | Credentials, iCloud CalDAV, Tracker, Publications, Roadmap, Notes, Care |

Credentials для запуска не нужен: при его недоступности Planner берёт учётную запись Apple из
переменных окружения.

## API

| Метод и путь | Результат |
| --- | --- |
| `GET /planner/days/{YYYY-MM-DD}?tz=Europe/Moscow` | Дела дня, события календаря в поясе `tz` и состояние календаря `{connected, error, events, synced_at}` |
| `POST /planner/days/{YYYY-MM-DD}/calendar-sync?tz=` | Заново получить события дня из iCloud; при сбое возвращаются прошлые события и `error` |
| `GET /planner/suggestions` | Группы подсказок `{key, title, items}` и сбои источников `failures` |
| `POST /planner/items` | Дело: `day`, `title`, по желанию `start_time`, `end_time`, `notes`, `source`, `source_ref`; ответ `{id, created}` |
| `PATCH`, `DELETE /planner/items/{id}` | Изменение, отметка `done`, перенос сменой `day`, порядок `position`; удаление |
| `GET`, `POST /planner/routines` | Регулярные дела: `frequency` (`daily`, `weekly`, `monthly`), `every`, `weekdays` (1 — понедельник), `start_date`, `end_date` |
| `GET`, `PATCH`, `DELETE /planner/routines/{id}` | Чтение, изменение и удаление регулярного дела |
| `GET`, `POST /planner/templates`, `DELETE /planner/templates/{id}` | Заготовки «Мои»: `title`, `notes`, `start_time`, `end_time` |

## Рабочий план

Переключатель «Личный / Рабочий» в Web UI показывает неделю задач Битрикс24. Её целиком отдаёт
[Development](development.md) через слот интерфейса `plannerWorkWeek`: Planner о задачах не знает, а
без Development переключателя нет.

## Подсказки

| Группа | Источник | Что предлагается |
| --- | --- | --- |
| Трекер | `TRACKER_URL` → `/tracker/items` | Что сейчас читаю, смотрю, играю и что хочу |
| Публикации | `PUBLICATIONS_URL` → `/publications` | Публикации в работе и заготовки |
| Следующее по планам | `ROADMAP_URL` → `/roadmap` | Несделанные пункты планов «Осьминога» |
| Из проектов | `ROADMAP_URL` → `/roadmap/open-plans` | Несделанные пункты планов остальных проектов; ссылка дела — `проект:пункт` |
| Рецепты | `CARE_URL` → `/care/recipes` | «Приготовить «рецепт»» со временем готовки |
| Из заметок, шаги из заметок | `NOTES_URL` → `/notes/day-plan` | Записи и шаги с отметкой «в план дня» |

Источник без адреса пропускается, неответивший попадает в `failures`. Командный центр и проекты —
отдельные источники: сбой одного не убирает подсказки другого. Источник дела хранится в
`source` (`manual`, `tracker`, `publication`, `routine`, `diary`, `roadmap`, `notes`, `recipe`), ссылка
— в `source_ref`: id пункта планов, id записи заметок или `<id записи>:<id шага>`, id рецепта.

## Правила

- **Повторения** (`recurrence.py`) действуют между `start_date` и `end_date`. `daily` — каждые N
  дней от начала; `weekly` — выбранные дни каждой N-й недели, считая от понедельника недели
  начала; `monthly` — каждый N-й месяц в день начала, в коротком месяце — в последний день.
- Повторения становятся делами при первом открытии дня; `uq_items_routine_day` даёт одно
  повторение в день. Удалённое или перенесённое повторение записывается в `routine_skips` и в
  исходный день не возвращается. Правка и удаление регулярного дела пересоздают или убирают
  невыполненные повторения с сегодняшнего дня, сделанные остаются.
- **Напоминание дневника** (`source=diary`) с той же ссылкой ставится в день один раз
  (`uq_items_diary_reminder_day`); повтор возвращает то же дело с `created: false`.
- **Календарь.** События дня запрашиваются в iCloud один раз, при первом открытии, и хранятся
  снимком в `calendar_days`; дальше читаются из базы до ручной синхронизации. Сбой синхронизации
  сохраняет прежние события, сбой календаря не мешает делам. CalDAV ходит только на доверенные
  хосты, не больше 5 перенаправлений, ответы ограничены по размеру; список календарей кешируется
  на час.

## Настройки

| Переменная | По умолчанию | Назначение |
| --- | --- | --- |
| `CREDENTIALS_URL` | `http://credentials:8000` | Источник учётной записи Apple; пусто — не обращаться |
| `APPLE_CREDENTIALS_KEY` | `appleid` | Машинный ключ записи «Логин и пароль» |
| `APPLE_ID`, `APPLE_APP_PASSWORD` | — | Запасная учётная запись, если записи в Credentials нет |
| `CALDAV_URL` | `https://caldav.icloud.com` | Сервер календаря |
| `TRACKER_URL`, `PUBLICATIONS_URL`, `ROADMAP_URL`, `NOTES_URL`, `CARE_URL` | адреса сервисов | Источники подсказок; пусто — выключено |
| `PLANNER_CALENDAR_SECONDS` | 8 | Бюджет запроса календаря |
| `PLANNER_SUGGESTIONS_SECONDS` | 5 | Бюджет запроса подсказок |

Подключение календаря описано в [инструкции пользователя](../user-guide.md#календарь-apple).

## Тесты

`tests/test_planner.py`: правила повторения, разбор iCalendar и CalDAV, подсказки, API на
PostgreSQL.
