# Roadmap — командный центр

Пункты планов и баги «Осьминога», разложенные по его сервисам, с отметкой «сделано», порядком
важности и скриншотами. Вкладки «Планы» и «Баги» раздела «Командный центр», в боте — `/plans`,
«План …» и «Баг …».

## Место в стенде

| Параметр | Значение |
| --- | --- |
| Код | `services/roadmap` |
| Сервис Compose | `roadmap`, порт 8000 внутри сети |
| Сети | `apps`, `database` |
| Тома | `roadmap_files` (скриншоты), `secrets-roadmap` |
| Данные | Схема `roadmap`: `tasks`, `task_images` |
| Вызывают | Gateway, Planner (подсказки), Telegram |
| Вызывает | — |

## API

| Метод и путь | Результат |
| --- | --- |
| `GET /roadmap` | Сервисы `areas` с названиями, все записи `tasks` по сервисам сверху вниз, `modified_at` |
| `GET /roadmap/export` | Планы и баги в Markdown: `{markdown}` |
| `POST /roadmap/tasks` | Новая запись `{kind, area, text}`; без `position` встаёт последней. Неизвестный сервис — `422` |
| `PATCH /roadmap/tasks/{id}` | `text`, `done`, `area`, `position`. `position` ставит запись на место среди записей того же вида и сервиса, смена `area` переносит её в конец другого сервиса |
| `DELETE /roadmap/tasks/{id}` | Удаление вместе с файлами скриншотов |
| `POST /roadmap/tasks/{id}/images` | Скриншот `file` (multipart) в конец записи. Не картинка — `415`, больше `MAX_IMAGE_BYTES` — `413`, больше 10 скриншотов — `409` |
| `GET /roadmap/images/{id}/content`, `DELETE /roadmap/images/{id}` | Файл скриншота, удаление |

```powershell
$body = @{ kind = 'bug'; area = 'notes'; text = 'Лишний щелчок при удалении' } | ConvertTo-Json
Invoke-RestMethod -Method Post http://127.0.0.1:8000/roadmap/tasks -ContentType 'application/json' -Body $body
```

## Правила

- Вид `kind`: `plan` или `bug`. Текст — до 2000 символов.
- Сервисы `area`: `general`, `center`, `development`, `planner`, `notes`, `publications`,
  `diary`, `museum`, `care`, `media`, `tracker`, `wishlist`, `credentials`, `telegram`,
  `exporter`. Колонка строковая, названия — в `AREA_TITLES` (`enums.py`), поэтому новый сервис
  не требует миграции.
- Приоритет — место записи в своём сервисе: чем выше, тем важнее.
- Изменение записи и добавление скриншота блокируют строку записи (`with_for_update`). Файл
  скриншота пишется до блокировки, затем проверяется предел в 10 скриншотов и берётся следующее
  место; места уникальны в пределах записи.
- Выгрузка (`export.py`): заголовок «Командный центр «Осьминога»», разделы «Планы» и «Баги»,
  внутри сервисы с записями, строки `- [x]` и `- [ ]`.
- Миграция `0002_tasks_by_area` перенесла прежние части и разделы планов в этот список с теми же
  id. Файл `docs/progress.md` сервис не читает.

## Настройки

| Переменная | По умолчанию | Назначение |
| --- | --- | --- |
| `MAX_IMAGE_BYTES` | 10 МиБ | Предел скриншота |
| `FILES_DIR` | `/var/lib/octopus/files` | Каталог файлов |

## Тесты

`tests/test_roadmap.py`.
