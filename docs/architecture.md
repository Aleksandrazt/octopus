# Архитектура «Осьминога»

Документ описывает устройство приложения на текущий момент: сервисы и их связи, сети, данные,
фоновое исполнение, безопасность и принятые решения. Подробности по каждому сервису — в
[описаниях сервисов](services/README.md).

## Назначение и границы

«Осьминог» — персональное однопользовательское приложение для рабочих и повседневных дел. Оно
запускается локально в Docker Compose на одном компьютере и даёт единый интерфейс к локальным
операциям (Git, файлы `.env`) и внешним платформам (Битрикс24, iCloud, Telegram).

Система хранит данные пользователя, ведёт состояние фоновых операций и обращается к внешним
сервисам; за работу самих внешних сервисов она не отвечает. Разрушительные операции (запись в
Git, перезапись `.env`, восстановление копии) требуют подтверждения пользователя. Платные API ИИ
не используются.

Внешние участники ([SystemContext.svg](diagrams/SystemContext.svg)):

| Внешняя система | Кто обращается | Зачем |
| --- | --- | --- |
| Битрикс24 (REST, входящий вебхук) | Development | Задачи, комментарии, проекты; только чтение |
| Git-серверы (SSH, HTTPS) | Execution Worker | Fetch, pull, push |
| iCloud CalDAV | Planner | События календаря |
| Telegram Bot API | Telegram | Длинный опрос и отправка сообщений |
| Файловая система хоста | Execution Worker, Tracker, Backup, Exporter | Репозитории, медиатека, копии, архивы |

## Стиль

Выбраны микросервисы с единым веб-интерфейсом и API Gateway. Каждый сервис владеет своей
предметной областью и данными, имеет свой API-контракт и жизненный цикл и может
разрабатываться, перезапускаться и переписываться независимо, пока сохраняет контракт.
Микросервисы выбраны ради границ изменений и технологической независимости; цена —
контракты, эксплуатация и сетевые отказы.

Принципы:

1. Сервис владеет своими таблицами; другие сервисы обращаются к его данным только через API.
2. Синхронные запросы — HTTP; фоновые задания — Redis Streams.
3. Долгие операции не держат пользовательский запрос: API возвращает идентификатор задачи.
4. PostgreSQL — источник истины; Redis — транспорт, не хранилище состояния.
5. Доставка может повторяться: обработчики и записи идемпотентны, ключом служит UUID или ключ
   источника.
6. Необязательная связь между разделами выключается пустым адресом `<СЕРВИС>_URL`, и раздел
   продолжает работать сам по себе.
7. Сервис видит по сети только тех, кого вызывает.

## Контейнеры

Диаграмма — [Containers.svg](diagrams/Containers.svg).

| Контейнер | Технология | Ответственность |
| --- | --- | --- |
| [web](services/web.md) | React 19, TypeScript, Vite, nginx | Интерфейс; `/api` → Gateway |
| [gateway](services/gateway.md) | Python, FastAPI, HTTPX | Точка входа, маршруты, защита, здоровье и журналы |
| [development](services/development.md) | FastAPI | Репозитории, задачи Битрикс24, своя очередь задач |
| [workflow](services/workflow.md) | FastAPI | Фоновые задачи и линейные сценарии |
| [task-manager](services/task-manager.md) | Go | Диспетчер очереди Redis Streams |
| [execution-worker](services/execution-worker.md) | Python, git | Git и `.env` в папках с кодом хоста |
| [credentials](services/credentials.md) | FastAPI, AES-256-GCM | Секреты и наборы env |
| [planner](services/planner.md) | FastAPI, CalDAV | План дня |
| [notes](services/notes.md) | FastAPI | Заметки, идеи, цели |
| [publications](services/publications.md) | FastAPI | Заготовки постов |
| [diary](services/diary.md) | FastAPI | Дневник с фото и видео |
| [museum](services/museum.md) | FastAPI | Личный музей |
| [moodboards](services/moodboards.md) | FastAPI | Мудборды |
| [care](services/care.md) | FastAPI | Уход, лекарства, рецепты, назначения врача |
| [tracker](services/tracker.md) | FastAPI, ffmpeg | Трекер и медиатека |
| [wishlist](services/wishlist.md) | FastAPI | Покупки |
| [roadmap](services/roadmap.md) | FastAPI | Планы и баги «Осьминога» и других проектов |
| [achievements](services/achievements.md) | FastAPI | Ачивки разделов, записи о них в дневник |
| [telegram](services/telegram.md), `telegram-watch` | FastAPI | Бот и просмотр больших файлов по ссылке |
| [exporter](services/exporter.md) | FastAPI, CLI | Перенос данных и установщик |
| [backup](services/backup.md) | CLI, `pg_dump` | Резервные копии (профиль `tools`) |
| [postgres](services/infrastructure.md#postgresql) | PostgreSQL 18 | Данные, схема и роль на сервис |
| [redis](services/infrastructure.md#redis) | Redis 8.4 | Очередь задач |
| [secrets-init](services/infrastructure.md#secrets-init), [db-init](services/infrastructure.md#db-init) | Python, одноразовые | Секреты, роли и схемы |

Наружу на `127.0.0.1` опубликованы только Web UI (`3000`), Gateway (`8000`) и PostgreSQL
(`15432`). Сервис просмотра `telegram-watch` (`8090`) по умолчанию тоже слушает только
`127.0.0.1` и открывается в сеть явно переменной `WATCH_BIND`.

### Блоки

Стенд делится на ядро (Gateway, Web UI, Exporter) и блоки, которые ставятся по выбору: Credentials,
Разработка (Development, Workflow, Task Manager, Execution Worker), Дневник, Трекер, Публикации,
План дня, Покупки, Заметки, Музей, Уход, Командный центр, Ачивки, Telegram. Каталог —
`scripts/windows/blocks.json`. Выбор хранится в `OCTOPUS_BLOCKS`; `start-octopus.ps1` пишет в
`.env.blocks` пустые адреса невыбранных блоков, и Compose подключает этот файл к сервисам после их
`.env.example`, поэтому связи с неустановленными разделами выключаются. Контейнеры блоков,
убранных из выбора, скрипт останавливает (`docker compose stop`): данные остаются, и блок
снова запускается, когда его возвращают в `OCTOPUS_BLOCKS`.

## Связи между сервисами

```text
web ──► gateway ──► все прикладные сервисы, workflow, exporter
                    └► credentials (пользовательский API, токен Gateway)

planner ──► tracker, publications, roadmap, notes, care (подсказки); credentials (appleid); iCloud
telegram ──► planner, tracker, notes, wishlist, diary, roadmap, museum, moodboards, care,
             publications;
             credentials (токен, пользователи); Bot API
tracker ──► diary (записи), publications (заготовки)
notes ──► publications (заготовки)
publications ──► diary (запись выложенного поста)
achievements ──► diary, tracker, notes, publications, planner, museum, care, wishlist,
                 roadmap (прогресс ачивок); diary (запись о полученной ачивке)
development ──► credentials (вебхук); Битрикс24
workflow ──► redis ──► task-manager ──► execution-worker ──► development (проекты),
                                                            credentials (наборы env)
telegram-watch ──► tracker (файлы)
```

Связи между разделами устроены одинаково: вызывающий хранит UUID записи другого сервиса и
повторным запросом получает ту же запись; удалённые на стороне владельца записи он узнаёт сверкой
одним запросом (`POST .../existing`) и снимает ссылку. Ключ источника (`tracker:<id>`,
`notes:<id>`, `museum:<id>`) не даёт создать дубль при повторе. Владелец данных о вызывающем не
знает: Diary не знает о трекере, Museum — о дневнике, Notes и Care — о плане дня.

## Сети

Контейнеры видят друг друга только там, где есть реальный вызов. Все сети, кроме `*-outside` и
`watch-public`, внутренние (`internal: true`): без выхода в интернет и публикации портов.

| Сеть | Кто в ней | Зачем |
| --- | --- | --- |
| `frontend` | web, gateway | Web UI проксирует `/api` в Gateway |
| `apps` | gateway, прикладные сервисы, workflow, exporter | Вызовы по `*_URL` |
| `secrets-access` | credentials, gateway, development, execution-worker, planner, telegram | Credentials видят только его потребители |
| `tasks` | gateway, task-manager, execution-worker, development | Задачи Worker и поиск проектов |
| `queue` | redis, workflow, task-manager | Очередь задач |
| `database` | postgres, сервисы с ролями, db-init, backup, exporter | База |
| `credentials-database` | postgres, credentials | База Credentials отдельно от общей сети базы |
| `watch` | telegram-watch, tracker | Сервис просмотра видит только трекер |
| `<сервис>-outside` | по одной на web, gateway, postgres, development, execution-worker, planner, telegram | Опубликованные порты и выход в интернет |
| `watch-public` | telegram-watch | Порт сервиса просмотра |

У каждого внешнего сервиса своя сеть `*-outside`: общая сеть дала бы имени сервиса второй адрес,
недоступный соседям. `secrets-init` работает без сети. Состав сетей проверяет
`tests/test_service_catalog.py`.

## Данные

- Один экземпляр PostgreSQL, у каждого сервиса своя роль и схема с тем же именем, свои миграции
  Alembic (история в `<схема>.alembic_version`). Внешних ключей между схемами нет: связи —
  идентификаторы и API. Позже сервис можно вынести в отдельную базу без смены контракта.
- Файлы разделов лежат в томах: `diary_files`, `tracker_files`, `publication_files`,
  `museum_files`, `moodboards_files`, `care_files`, `roadmap_files`; видео и книги трекера — в `tracker_media` или папке хоста
  `TRACKER_MEDIA_DIR`. База хранит метаданные. Файл пишется до метаданных и удаляется при
  неудачной транзакции, файлы удалённых записей стираются после подтверждения транзакции: при сбое
  может остаться файл без метаданных, но не метаданные без файла.
- Повторы файлов в дневнике и трекере отсекаются по SHA-256.
- Redis хранит только очередь задач; состояние сценариев — в PostgreSQL.
- Резервная копия — база, том `secrets` и тома файлов в одном зашифрованном файле
  ([backup.md](backup.md)). Перенос блоков между стендами без дублей — [export.md](export.md).
  `tracker_media` не входит ни туда, ни туда.

Модель данных — [ERDiagram.svg](diagrams/ERDiagram.svg); диаграмма проектировалась заранее и
показывает основные сущности, а не все таблицы.

## Фоновое исполнение

Git-операции и работа с `.env` не выполняются в HTTP-обработчике: они уходят задачей в очередь
([ExecutionWorkerDiagram.svg](diagrams/ExecutionWorkerDiagram.svg),
[SequenceDiagram.svg](diagrams/SequenceDiagram.svg)).

1. Gateway принимает `PUT /tasks/{id}` или `PUT /runs/{id}` и передаёт в Workflow.
2. Workflow записывает команду в `workflow.tasks` (outbox). Фоновый цикл атомарно добавляет её в
   поток `tasks` и ставит статус `queued` в хеш `task:<id>`.
3. Task Manager читает поток группой `managers`, ставит `running` и вызывает `POST /execute` у
   Execution Worker с токеном.
4. Worker берёт путь проекта у Development и выполняет Git; значения наборов env получает и
   отдаёт напрямую Credentials, в очередь они не попадают.
5. Task Manager одной транзакцией записывает `succeeded` с результатом или `failed` с ошибкой.
6. Workflow читает результат, ведёт сценарий к следующему шагу, паузе или итогу.

Сообщение очереди — JSON с полями `id` (UUID задачи, задаёт клиент), `type` и `input`. Контракт
описан в `services/common/queue_contract.py` и генерируется для Go. Повторная доставка допускается:
`XAUTOCLAIM` забирает потерянное сообщение не раньше минуты и бюджета Worker, после трёх
неудачных доставок задача получает `failed`, повреждённые сообщения уходят в `tasks:invalid`.

Состояния ([StateMachine.svg](diagrams/StateMachine.svg)): задача — `queued`, `running`,
`succeeded`, `failed`; сценарий — `running`, пауза `waiting_for_input` и итог `succeeded`,
`recovered`, `failed` или `cancelled`. Состояниями владеет Workflow; Task Manager бизнес-статусы
не меняет.

## Безопасность

Модель угроз рассчитана на одного пользователя и локальную установку: Gateway, Web UI и
PostgreSQL доступны только на `127.0.0.1`, входа в интерфейс нет. Итоги аудита — в
[security-audit.md](security-audit.md).

| Угроза | Защита |
| --- | --- |
| Чужой сайт в браузере обращается к API (DNS rebinding, CSRF) | Gateway и nginx принимают только хосты `localhost` и `127.0.0.1`; запросы записи с чужим `Origin` или `Sec-Fetch-Site: cross-site` получают `403` |
| Утечка дампа базы или копии | Секреты зашифрованы AES-256-GCM, мастер-ключ хранится вне базы, в томе `secrets`; копия целиком зашифрована паролем |
| Сервис читает чужие секреты | `secrets-init` кладёт каждому сервису в его том только его файлы; Credentials выдаёт значение по ключу только сервису из `allowed_services` записи и только по его токену |
| Подмена шифротекста между записями | UUID записи входит в аутентифицируемые данные шифра |
| Компрометация ключа | Ротация: новый ключ первым в списке, старые остаются для расшифровки |
| Утечка в журналы и кеши | Значения не попадают в списки и журналы; ответы с открытыми значениями — `Cache-Control: no-store` |
| Разрушительная запись в Git | Нужны `GIT_ALLOW_WRITE=1` и `confirmed: true`; защищённые ветки, push без force, SSH только по `known_hosts` хоста |
| Плоская сеть контейнеров | Отдельные внутренние сети по реальным вызовам, Credentials вне общих сетей |
| Чужой человек пишет боту | Бот отвечает только допущенным id в личном чате, в группах молчит |
| Ссылка на просмотр попала к чужому | Подпись HMAC-SHA256, один файл, 12 часов; сервис просмотра видит только трекер |
| Ресурсы хоста | Пределы памяти, процессора и числа процессов у Worker, Tracker, Exporter и Backup; контейнеры работают не от root, кроме `secrets-init` и Backup |

Не защищено: любой процесс этого компьютера с доступом к `127.0.0.1:8000` или `:3000` может
прочитать значения через пользовательский API, в том числе экспортом. Вход пользователя —
условие для открытия доступа не только с localhost.

## Наблюдаемость

Каждый Python-сервис и Task Manager ведёт в памяти журнал последних 1000 HTTP-запросов и
сообщений `logging` и снимок нагрузки (память, процессор, потоки, запросы в минуту, время ответа).
Gateway собирает их в `GET /monitoring/services`, Web UI показывает во вкладке «Логи» командного
центра. `/health` подтверждает доступность процесса; `GET /check_all_services` — сетевую
доступность и формат ответов, а сервисы без адреса отмечает `disabled`: по этой отметке Web UI
собирает меню, вкладки и встраивания только из установленных разделов. Workflow отвечает `503` на `/health` после трёх сбоев подряд в
фоновом цикле.

## Решения

| Решение | Причина | Цена |
| --- | --- | --- |
| ADR-001. Микросервисы | Независимая разработка и технологии | Контракты, эксплуатация, сетевые отказы |
| ADR-002. HTTP для синхронных вызовов, Redis Streams для фоновых | Долгие операции не держат запрос | Надёжная доставка требует outbox и идемпотентности |
| ADR-003. Один PostgreSQL, схема и роль на сервис | Не поднимать сервер на каждый сервис | Временный компромисс, общей схемы нет |
| ADR-004. Диспетчер на Go, исполнитель на Python | Конкурентная диспетчеризация отдельно от локальных инструментов | Два языка в стенде |
| ADR-005. Секреты создаёт `secrets-init` | Стенд поднимается одной командой без ручного `.env` | Потеря тома `secrets` — потеря мастер-ключа |
| ADR-006. Без платных API ИИ | Решение пользователя: задача копируется в Claude вручную | Нет автоматического ревью и вычитки |
| ADR-007. Планы проекта в базе (Roadmap) вместо `docs/progress.md` | Правка из интерфейса и бота | История этапов осталась в документе |

## Открытые вопросы

1. Аутентификация пользователя в Gateway до открытия доступа не только с localhost.
2. Политика хранения завершённых задач, журналов и картинок выложенных публикаций.
3. Несколько репозиториев в одном сценарии разработки.
4. Просмотр по ссылке вне дома через VPN и проверка с телефона.
