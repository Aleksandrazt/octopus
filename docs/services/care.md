# Care — здоровье и уход

Недельное расписание ухода за кожей и средства, лекарства, витамины и добавки с расписанием и
отметками о приёме, рецепты. Раздел Web UI «Здоровье и уход», в боте — `/care` и `/recipes`.

## Место в стенде

| Параметр | Значение |
| --- | --- |
| Код | `services/care` |
| Сервис Compose | `care`, порт 8000 внутри сети |
| Сети | `apps`, `database` |
| Тома | `secrets-care` |
| Данные | Схема `care`: `skin_steps`, `skin_products`, `medicines`, `intakes`, `recipes` |
| Вызывают | Gateway, Planner (рецепты в подсказках), Telegram |
| Вызывает | — |

## API

| Метод и путь | Результат |
| --- | --- |
| `GET /care/skin/schedule` | Неделя ухода `{"slots": [...]}`: день `weekday` (1 — понедельник), период `period` (`morning`, `evening`), шаги `{title, accent}` |
| `PUT /care/skin/schedule/{weekday}/{period}` | Заменяет шаги слота целиком, не больше 30; пустой список очищает слот |
| `GET`, `POST /care/skin/products`; `GET`, `PATCH /care/skin/products/{id}`; `POST .../bulk-delete` | Средства: `title`, `purpose`, `notes`, `in_use`; фильтры `in_use`, `search` |
| `GET`, `POST /care/medicines`; `GET`, `PATCH /care/medicines/{id}`; `POST .../bulk-delete` | Лекарства: `title`, `kind`, `dose`, `times` (`HH:MM`), `weekdays`, `starts_on`, `ends_on`, `active`; удаление вместе с отметками |
| `GET /care/days/{YYYY-MM-DD}` | Уход этого дня недели и положенные приёмы `{medicine_id, title, kind, dose, time, taken, taken_at}` |
| `PUT /care/medicines/{id}/intakes` | Отметка приёма `{"day", "time", "taken"}` |
| `GET`, `POST /care/recipes`; `GET`, `PATCH /care/recipes/{id}`; `POST .../bulk-delete` | Рецепты: `title`, `description`, `servings`, `cook_minutes`, `ingredients` `[{name, amount}]`, `steps`; `search` ищет и по продуктам |

## Правила

- Виды лекарств: `vitamin` (по умолчанию), `supplement`, `medicine`.
- Приём положен, если лекарство активно, день в пределах курса и подходит день недели; пустой
  список дней — каждый день (`dosing.py`).
- Отметка приёма уникальна по лекарству, дню и времени (`uq_intakes_dose`): повтор ничего не
  меняет, `taken: false` снимает отметку даже после смены расписания. Отметка времени не по
  расписанию — `422`, нет лекарства — `404`.
- Слот ухода заменяется целиком одним запросом, поэтому порядок шагов не расходится.
- Миграция `0002_seed_skin_schedule` кладёт начальное расписание и средства, только если таблицы
  пусты.
- Продукты и шаги рецепта хранятся в JSONB. Planner хранит у дела id рецепта; сам Care о плане
  дня не знает.

## Настройки

Только подключение к базе.

## Тесты

`tests/test_care.py`, бот — `tests/test_telegram_care.py`.
