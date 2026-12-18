# Аудит безопасности «Осьминога»

Дата: 2026-12-19. Ветка: `security-audit` от `main` (5aa2b47).

Аудит статический: код, конфигурация Compose, Dockerfile и nginx, `npm audit`. Живой стенд не запускался, `pip-audit` и `govulncheck` не установлены. Риски оценены с учётом того, что приложение однопользовательское и работает на localhost.

## Сводка

| # | Важность | Проблема |
| --- | --- | --- |
| 1 | Высокая | Нет проверки Host и аутентификации: через DNS rebinding чужой сайт читает все секреты |
| 2 | Средняя | Подтверждение записи в Git и `.env` — флаг клиента, `PUT /tasks/{id}` обходит одобрение |
| 3 | Средняя | Плоская docker-сеть: пользовательские маршруты Credentials, worker, exporter и Redis без аутентификации |
| 4 | Средняя | `telegram-watch` по умолчанию слушает `0.0.0.0:8090` по HTTP |
| 5 | Средняя | Хранимая XSS: FB2 отдаётся inline как `+xml` |
| 6 | Низкая | Нет CSP, `frame-ancestors`, `nosniff`, `Referrer-Policy` |
| 7 | Низкая | `project_env_apply/capture` работает с любым файлом репозитория |
| 8 | Низкая | CalDAV отправляет пароль на `href` из ответа сервера без проверки домена |
| 9 | Низкая | Имена разделов из описи копии не проверяются при восстановлении |
| 10 | Низкая | Exporter и backup работают от root, postgres получает весь том секретов |
| 11 | Низкая | ffmpeg без таймаута и `-protocol_whitelist`, нет лимитов ресурсов контейнеров |
| 12 | Низкая | Загрузки без верхнего предела (`client_max_body_size 0`), gateway читает тело в память |
| 13 | Низкая | Go 1.25.1 (уязвимая stdlib), python-multipart 0.0.20 |
| 14 | Низкая | `StrictHostKeyChecking=accept-new`, неполное усиление git-конфига |
| 15 | Инфо | Экспорт секретов в открытом JSON, буфер обмена не очищается, журнал выдачи только в памяти |

## Статус исправлений

Все пункты исправлены в ветке `security-audit`, кроме отмеченных ниже. Подробности по каждому пункту — в разделах после этого.

| # | Что сделано |
| --- | --- |
| 1 | nginx: `server_name localhost 127.0.0.1`, остальные Host получают `return 444`. Gateway: `TrustedHostMiddleware`, проверка `Origin`/`Sec-Fetch-Site` для изменяющих запросов (`GATEWAY_ALLOWED_HOSTS`) |
| 2 | Тип команды проверяется по закрытому набору. Команды записи без `confirmed: true` получают 422, в том числе в сценариях. Аргументы записи нельзя брать из результата другого шага. Задачи выполняет только task-manager с токеном Worker |
| 3 | Сети Compose по реальным вызовам, все внутренние сети `internal: true`. У Redis есть пароль, `/execute` требует токен Worker. Пользовательские маршруты Credentials принимают только токен Gateway. Exporter работает от 10001 |
| 4 | `WATCH_BIND=127.0.0.1` по умолчанию, `--no-access-log`, экранирование `quote=True`, `nosniff` |
| 5 | FB2, EPUB, DjVu и MOBI отдаются вложением как `application/octet-stream`. Пользовательские файлы получают `nosniff` и `CSP: sandbox` через общий `services/common/file_responses.py` |
| 6 | CSP, `X-Frame-Options`, `nosniff`, `Referrer-Policy` и `server_tokens off` в nginx. `nosniff` во всех ответах Gateway. `/docs` открывается только при `GATEWAY_DOCS=1` |
| 7 | `target` в Worker и Credentials принимает только `.env` и `.env.<имя>` |
| 8 | CalDAV проверяет домен перед каждым запросом. Ответ ограничен 10 МиБ, `DOCTYPE` и `ENTITY` отклоняются |
| 9 | Имена разделов проверяются шаблоном и сверяются с подключёнными томами до любых изменений |
| 10 | Postgres получает свой том `secrets-postgres`, расширен `.dockerignore`. Backup остаётся от root (обоснование в `docs/backup.md`) |
| 11 | У ffprobe и ffmpeg есть таймауты, `-protocol_whitelist file` и белый список демультиплексоров. У Worker, трекера, exporter и backup есть лимиты памяти, процессора и процессов |
| 12 | Лимиты тела в Gateway и nginx по маршрутам. Exporter проверяет MAGIC по первым байтам и свободное место, предел `EXPORT_MAX_UPLOAD_BYTES`. `.`/`..` в параметрах пути получают 404 |
| 13 | `golang:1.25.14-alpine`, `python-multipart==0.0.37` |
| 14 | `StrictHostKeyChecking=yes` с `known_hosts` хоста, `credential.helper=` и `core.askPass=` пустые, `GIT_CONFIG_NOSYSTEM=1` |
| 15 | Экспорт секретов по умолчанию шифруется паролем, открытый JSON доступен отдельной кнопкой. Буфер очищается через 45 с. Журнал выдачи хранится в таблице Credentials (365 дней). `safeHref` используется во всех пользовательских ссылках |

Осталось сознательно:

- **Одобрение записи в Git на сервере паузой сценария.** Без аутентификации пользователя это лишь второй запрос от того же клиента, поэтому защиты оно не добавляет. Вместо него закрыт путь к Gateway с чужих сайтов (п. 1) и путь в Worker в обход workflow (п. 3).
- **`protocol.file.allow=never`.** Локальные bare-remote поддерживаются по замыслу.
- **`.:/repo:ro` у exporter.** Установщику нужна проверка рабочей копии через `git status`. Exporter видит корневой `.env`, но теперь работает не от root и доступен только из внутренней сети.
- **Backup от root.** Восстановление меняет владельцев файлов в томах.

Проверки: pytest 1165 passed с PostgreSQL 18, ruff, `go vet` и `go test`, `docker compose config`, фронтенд (lint, typecheck, 754 unit-теста, build), `nginx -t`. e2e Playwright не запускались.

Живой стенд после пересборки (2026-12-19): все 19 сервисов healthy.

- Запросы с чужим Host: nginx закрывает соединение, Gateway отвечает 400.
- POST с чужим `Origin` получает 403, `/docs` — 404.
- Credentials без токена отвечает 401, из сервиса, который не его потребитель, он недоступен по DNS.
- `/execute` без токена отвечает 401, Redis без пароля — `NOAUTH`.
- Порты опубликованы только на `127.0.0.1`, у трекера нет выхода в интернет.
- Все разделы Web UI открываются без ошибок CSP, задачи Git проходят всю цепочку до Worker.

При проверке понадобились две правки:

- Общая внешняя сеть `edge` заменена своей сетью `<сервис>-outside` у каждого сервиса. В общей сети DNS отдавал соседям адрес, недоступный из-за `enable_icc=false`, и подключения к базе зависали.
- В Docker Compose 2.24.6 есть ошибка: при создании контейнер иногда не подключается к одной из нескольких сетей. Исправлена в 2.24.7, требование записано в `docs/local-development.md`.

## 1. DNS rebinding открывает весь API (высокая)

- `frontend/nginx.conf:1-17`: нет `server_name`, `proxy_set_header Host $host` пропускает любой Host.
- `services/gateway/main.py`: нет аутентификации, `TrustedHostMiddleware` и проверки `Origin`.
- `services/gateway/tables/credentials.py:23`: проксируется `GET /credentials/export`, отдающий все записи открытым текстом (`services/credentials/main.py`, `export`). Через gateway доступны также `reveal`, `/exporter/jobs` и `/exporter/files`.

Сценарий: пока стенд запущен, пользователь открывает страницу злоумышленника. DNS домена после короткого TTL переключается на 127.0.0.1. Для браузера скрипт остаётся в своём origin, а сервер принимает любой Host. Скрипт читает `/api/credentials/export` на `:3000` или `:8000` и получает пароли, токен бота, вебхук Bitrix и пароль iCloud. Через тот же путь доступно всё из пунктов 2 и 5. Привязка к 127.0.0.1 от этого не защищает. Chrome частично блокирует такую атаку (Local Network Access), Firefox нет.

Как исправить:

- в nginx `server_name localhost 127.0.0.1;` и отдельный `default_server` с `return 444;`;
- в gateway `TrustedHostMiddleware(allowed_hosts=["localhost", "127.0.0.1", "gateway"])`;
- для небезопасных методов и для `export`/`reveal` проверять `Origin`/`Sec-Fetch-Site`;
- лучше всего ввести локальный токен или cookie `SameSite=Strict` и проверять их в gateway.

## 2. Подтверждение Git-записи только на клиенте (средняя)

- `services/gateway/tables/workflow.py:24`: `PUT /tasks/{task_id}` проксируется как есть.
- `services/workflow/service.py:51-58` сохраняет задачу любого `type`. `services/common/schemas/task.py:18`: `type: str`.
- `services/execution_worker/task_context.py:69`: `confirmed` берётся из `task.input`. Фронт всегда присылает `true` (`gitApi.ts:75`, `envApi.ts:131,137`).
- `docker-compose.yaml:405`: `GIT_ALLOW_WRITE` по умолчанию `1`.

Сценарий: при атаке из п. 1, из любого локального процесса или соседнего контейнера запрос `{"type": "git_write", ...}` выполнит push, merge, удаление ветки или drop stash ключами SSH хоста без одобрения. Обычный CSRF не пройдёт: PUT с JSON требует preflight.

Как исправить: в workflow разрешить через `/tasks` только читающие типы. `git_write` и `project_env_*` запускать только сценарием с обязательной паузой-одобрением на сервере.

## 3. Плоская внутренняя сеть (средняя)

- В `docker-compose.yaml` нет `networks:`, все контейнеры в одной сети, в том числе открытый в LAN `telegram-watch`.
- У Redis нет `requirepass`. `POST /execute` у execution-worker без токена.
- Токен сервиса в Credentials проверяется только на `/internal/*`. `GET http://credentials:8000/credentials/export` доступен любому контейнеру, поэтому `allowed_services` и `ENV_SET_READERS` обходятся.
- Exporter (`services/images/exporter/Dockerfile`) работает от root, держит пароль администратора Postgres, монтирует тома `secrets` на запись и `.:/repo:ro` (там корневой `.env` с `BACKUP_PASSPHRASE`). HTTP API у него тоже без аутентификации.

Сценарий: RCE в любом контейнере (watch, вредный конфиг репозитория у worker) даёт все секреты и запуск `git_write` через Redis.

Как исправить:

- отдельные сети `internal: true`: для credentials, postgres и exporter своя, для redis, task-manager и worker своя, watch в сети только с tracker;
- `requirepass` у Redis;
- токен gateway → сервисы на пользовательских маршрутах Credentials и токен task-manager → worker;
- exporter запускать от непривилегированного пользователя и монтировать только то, что нужно для `git archive`.

## 4. telegram-watch открыт в сеть (средняя)

`docker-compose.yaml:339`: `${WATCH_BIND:-0.0.0.0}:8090`, обычный HTTP. Ссылки подписаны HMAC-SHA256, срок жизни 12 часов, `/docs` выключены. Но ссылка работает как bearer-токен: она передаётся открытым текстом и попадает в access-лог uvicorn. При UPnP или пробросе порта сервис виден из интернета.

Как исправить: по умолчанию `WATCH_BIND=127.0.0.1`, наружу открывать явно и лучше на адрес VPN (Tailscale/WireGuard). Сократить срок ссылки, запускать с `--no-access-log`. В `watch.py:76-80` экранировать через `html(..., quote=True)`.

## 5. Хранимая XSS через FB2 (средняя)

`services/tracker/media_formats.py:79` распознаёт FB2 по подстроке `<FictionBook`. `services/tracker/main.py:406-417` отдаёт файл как `application/x-fictionbook+xml` с `inline`. Браузер рендерит `+xml` и выполняет XHTML-`<script>` в origin приложения. Сценарий: книга с сомнительного сайта загружена в трекер и открыта в новой вкладке. Скрипт получает доступ ко всему API, включая секреты.

Как исправить: всё, кроме видео и PDF, отдавать с `attachment` (FB2 — как `application/octet-stream`). Для пользовательских файлов добавить `X-Content-Type-Options: nosniff` и `Content-Security-Policy: sandbox`.

## 6. Нет защитных заголовков (низкая)

В `frontend/nginx.conf` `add_header` есть только для Cache-Control. Нужен общий сниппет с `always`, подключённый в каждый `location` со своим `add_header`:

- `Content-Security-Policy: default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'`;
- `X-Content-Type-Options: nosniff`;
- `Referrer-Policy: no-referrer`;
- `server_tokens off`.

Также стоит отключить `/docs` и `/openapi.json` у gateway вне разработки.

## 7–15. Прочее (низкая и инфо)

- **7.** `services/execution_worker/env_sets.py:211-226` (`requested_target`) запрещает `..`, `.git` и абсолютные пути, но разрешает любой файл. Можно перезаписать `package.json` или `.husky/pre-commit`, а `capture` прочитает любой файл в Credentials. Разрешить только `^\.env(\.[\w-]+)?$`.
- **8.** `services/planner/calendar/caldav.py:154-175`: `href` из PROPFIND запрашиваются с Basic-auth без `_trusted()`, проверяются только переадресации. Вызывать `_trusted(url)` в начале `_follow`. Для XML перейти на `defusedxml`.
- **9.** `services/backup/config.py:56`: `volumes_dir / name` с именем раздела из описи. Опись с `../..` приведёт к замене чужого каталога. Принимать только имена из `mounted_sections()`.
- **10.** Backup и exporter работают от root. Postgres получает весь том `secrets` (`docker-compose.yaml:623`), хотя ему нужен один файл. `BACKUP_PASSPHRASE` лежит в `.env`, копии по умолчанию хранятся в `./backups` рядом. В `.dockerignore` нет `backups/`, `exports/`, `**/*.env`, `CONSOLE.local.md`.
- **11.** `services/tracker/ffmpeg.py:111-165`: нет таймаута и `-protocol_whitelist file`. В compose нет `mem_limit`, `pids_limit`, `cpus`.
- **12.** `client_max_body_size 0` для exporter и медиа трекера. `services/exporter/library.py:198-210` проверяет сигнатуру только после записи всего тела. `services/gateway/proxy.py` читает тело целиком в память, на `:8000` лимита нет. `passthrough.py` пропускает `..` в параметрах пути: до `/internal` не добраться, но стоит отклонять.
- **13.** `services/images/go/Dockerfile:1`: `golang:1.25.1-alpine`, обновить до последнего патча 1.25. Обновить `python-multipart` с 0.0.20 до актуальной версии.
- **14.** `StrictHostKeyChecking=accept-new` при эфемерном `/tmp/known_hosts` — заменить на `yes`. В `git_cli.py` добавить `-c credential.helper= -c core.askPass= -c protocol.file.allow=never` и `GIT_CONFIG_NOSYSTEM=1`.
- **15.** Экспорт секретов (`TransferActions.tsx`) сохраняется открытым JSON, его стоит шифровать через `EncryptingWriter`. Буфер обмена (`lib/clipboard.ts`) очищать через 30–60 с. Журнал выдачи секретов (`ServiceJournal`) живёт только в памяти. В `href` проверять схему через общий `safeHref` (сейчас от `javascript:` защищает только React 19).

## Проверено, проблем нет

- **Код:** нет `shell=True`, `os.system`, `eval`/`exec`, `pickle`, `yaml.load`, процессы запускаются со списками аргументов. Аргументы git защищены (`--`, `--end-of-options`, проверка имён веток, hooks и fsmonitor отключены, `protocol.ext` запрещён). SQL только через ORM или `psycopg.sql`.
- **Шифрование:** AES-256-GCM с ключом из `secrets.token_bytes`, случайным nonce и AAD = домен + id записи. Копии: scrypt (2^17) и AES-GCM по блокам. Токены сервисов сравниваются через `compare_digest`, ответы с секретами помечены `no-store`.
- **Роли БД:** без SUPERUSER, каждая владеет своей схемой. Секреты сервисов лежат в отдельных томах `:ro`.
- **Репозиторий и логи:** в git и истории нет `.env`, токенов и ключей. Логи не содержат значений и URL с токенами.
- **Файлы:** формат определяется по сигнатуре, SVG и Pillow не используются, ключи — UUID, обхода пути нет, tar распаковывается с `filter="data"`.
- **Telegram:** long polling, доступ только для `allowed_users` в личном чате.
- **Фронтенд:** нет `dangerouslySetInnerHTML` и `innerHTML`, BBCode разбирается в React-элементы, MSW не попадает в production, source maps нет, секреты не хранятся в браузере. `npm audit`: 0 уязвимостей.
- **Контейнеры:** работают не от root (кроме п. 10), нет `privileged` и `docker.sock`, порты опубликованы на 127.0.0.1 (кроме watch).

## История Git

Проверены все 127 коммитов во всех локальных и удалённых ветках (`git rev-list --all --objects`), включая файлы, которые позже удалили. Каждый blob один раз прогнан по шаблонам и на высокую энтропию.

- **Шаблоны:** токен Telegram-бота, вебхук Bitrix24, приватные ключи PEM/OpenSSH, ключи AWS, GitHub, Slack, Google и OpenAI/Anthropic, JWT, URL с паролем, пароль приложения Apple, мастер-ключ `k1:`, присваивания `*PASSWORD/TOKEN/SECRET/PASSPHRASE/WEBHOOK=`, адреса домашней сети, телефоны, почта.
- **Имена файлов:** `.env`, `*.pem`/`*.key`, `id_rsa`, дампы, `.cbak`, копии, экспорты, `known_hosts`, `cookies`, `.har`.

Итог: утечек нет. В истории только `.env.example` с пустыми значениями или заглушками (`замени-на-…`, `replace-with-…`), тестовые значения CI (`*_test`, `secret-token@git.example`, `abcd-efgh-…` для iCloud), адрес-пример `192.168.1.10` в документации и алфавит генератора паролей во фронте. Двоичный файл в истории один — аватар бота.

Персональные данные: в 86 коммитах автором указан личный адрес почты на yandex.ru, в остальных — GitHub noreply. Репозиторий приватный, так что это не утечка. Перед тем как открыть репозиторий, переключи `git config user.email` на noreply-адрес GitHub. Переписывать уже сделанные коммиты при приватном репозитории не нужно.

## Не проверено

`pip-audit` и `govulncheck` не запускались, Python-зависимости сверены вручную. Изоляция сети живого стенда и защита браузеров от rebinding на практике не проверялись.

## Порядок исправления

1. Проверка Host в nginx и gateway, `WATCH_BIND=127.0.0.1` по умолчанию, FB2 как `attachment`, защитные заголовки в nginx. Это небольшие правки, которые закрывают пп. 1, 4, 5 и 6.
2. Серверное одобрение `git_write`/`project_env_*` и ограничение `target` шаблоном `.env*`.
3. Сети Compose, `requirepass` у Redis, токены на внутренних маршрутах, exporter без root.
4. Остальное из пп. 8–15.
