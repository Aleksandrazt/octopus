# Exporter — перенос данных и установщик

Переносит данные выбранных блоков между стендами без дублей и собирает установщик для Windows.
Вкладка «Перенос данных» командного центра и скрипт `scripts/windows/data-octopus.ps1`.
Пользовательская сторона, правила импорта и формат архива — в [export.md](../export.md).

## Место в стенде

| Параметр | Значение |
| --- | --- |
| Код | `services/exporter`: HTTP API и командная строка (`python -m services.exporter`) |
| Образ | `services/images/exporter/Dockerfile` (Python и git, пользователь 10001) |
| Сервис Compose | `exporter`, порт 8000 внутри сети, команда `serve`; входит в ядро стенда |
| Сети | `apps`, `database` |
| Тома | `EXPORT_DIR` (`./exports`) → `/exports`; `secrets` и `secrets-credentials` (запись ключей Credentials); тома файлов разделов; репозиторий `.` → `/repo` только для чтения |
| Ресурсы | `EXPORTER_MEM_LIMIT=2g`, `EXPORTER_CPUS=1`, `EXPORTER_PIDS_LIMIT=256` |
| Данные | Архивы `octopus-export-*.cexp` и установщики в `EXPORT_DIR`; к базе подключается администратором |
| Вызывают | Gateway |

## API

| Метод и путь | Результат |
| --- | --- |
| `GET /exporter/blocks` | Блоки стенда и признак установленности |
| `GET /exporter/files` | Архивы и установщики в `EXPORT_DIR` |
| `POST /exporter/files` | Загрузка архива потоком, до `EXPORT_MAX_UPLOAD_BYTES` (100 ГиБ) |
| `GET`, `DELETE /exporter/files/{name}` | Скачать или удалить файл |
| `GET /exporter/installer` | Коммит, из которого соберётся установщик, и незакоммиченные изменения |
| `POST /exporter/jobs` | Фоновое задание `export`, `inspect`, `import` или `installer`; пароль архива передаётся только в теле. Для `import` поле `on_conflict` — `keep` (по умолчанию), `newer` или `archive` |
| `GET /exporter/jobs`, `GET /exporter/jobs/{id}` | Задания и итог |

Задания идут по одному: занятый исполнитель отвечает ошибкой `JobBusyError`. Пароль сервис не
сохраняет и не возвращает.

## Блоки

| Блок | Схема | Файлы |
| --- | --- | --- |
| `credentials` | `credentials` | Ключи шифрования по политике `CredentialsKeysPolicy` |
| `development` | `development` | — |
| `workflow` | `workflow` | — |
| `diary` | `diary` | `diary_files` |
| `tracker` | `tracker` | `tracker_files` (без `tracker_media`) |
| `publications` | `publications` | `publication_files` |
| `planner` | `planner` | — |
| `wishlist` | `wishlist` | — |
| `notes` | `notes` | — |
| `museum` | `museum` | `museum_files` |
| `moodboards` | `moodboards` | `moodboards_files` |
| `care` | `care` | `care_files` |
| `roadmap` | `roadmap` | `roadmap_files` |

Блок установлен, если его сервис хотя бы раз применил миграции. Новый блок — запись в `BLOCKS`
(`blocks.py`); особые правила подключаются политикой `BlockPolicy`, сервисы менять не нужно.

## Правила

- Устройство таблиц читается из каталога PostgreSQL, моделей сервисов экспортер не знает.
- Выгрузка идёт одной транзакцией `REPEATABLE READ` через `COPY`, поэтому архив согласован.
- Импорт загружает строки во временные таблицы и вставляет `ON CONFLICT DO NOTHING`: ничего не
  удаляет, повторный импорт ничего не добавляет. Отличающиеся записи обновляет политика
  `ConflictPolicy` (`conflicts.py`, ключ `--on-conflict`): `keep`, `newer` или `archive`. Итог
  считает обновлённые (`updated`) и отличающиеся, но не перенесённые (`kept`) строки. Строки, совпавшие по
  уникальному ключу, связываются с записями стенда; строки со ссылкой на отсутствующую запись
  пропускаются. По умолчанию импорт — проверка без изменений.
- Блок другой сборки переносится по общим колонкам; потеря колонок требует `--allow-partial`.
- Ключи Credentials сливаются с ключами стенда, при совпадении id ключ получает новый id
  (`keyring.py`); Credentials подхватывает их без перезапуска.
- Установщик собирается из `git archive HEAD` смонтированного репозитория.

## Настройки

| Переменная | По умолчанию | Назначение |
| --- | --- | --- |
| `EXPORT_DIR` (корневой `.env`) | `./exports` | Папка архивов на хосте |
| `EXPORT_PASSPHRASE` | — | Пароль архива для командной строки |
| `EXPORT_MAX_UPLOAD_BYTES` | 100 ГиБ | Предел загружаемого архива |

## Тесты

`tests/test_exporter.py` (на PostgreSQL), `test_exporter_api.py`, `test_service_catalog.py`.
