# Execution Worker — исполнитель Git и env

Выполняет локальные операции над репозиториями хоста: чтение состояния Git, запись (ветки,
stash, fetch, pull, merge, push), обзор папок с кодом, сверку и запись `.env`. Задачи принимает
только от [Task Manager](task-manager.md); пользователь ставит их через Gateway (`PUT /tasks/{id}`,
см. [Workflow](workflow.md)) или кнопками раздела «Разработка».

## Место в стенде

| Параметр | Значение |
| --- | --- |
| Код | `services/execution_worker`, свой `Dockerfile` (Python 3.13, git, openssh-client, пользователь `worker`, uid 10001) |
| Сервис Compose | `execution-worker`, порт 8000 внутри сети |
| Сети | `tasks`, `secrets-access`, `execution-worker-outside` (выход к Git-серверам) |
| Тома | `secrets-execution-worker` (токен задач, токен Credentials); папки `CODE_ROOT_1..3` → `/code/1..3`; `GIT_SSH_DIR` → `~/.ssh` только для чтения |
| Ресурсы | `WORKER_MEM_LIMIT=2g`, `WORKER_CPUS=2`, `WORKER_PIDS_LIMIT=512` |
| Данные | Своей базы нет; работает с примонтированными репозиториями |
| Вызывают | Task Manager (`POST /execute` с `Authorization: Bearer <worker_token>`) |
| Вызывает | Development (`GET /projects/{id}`), Credentials (`/internal/env-sets`) |

## Типы задач

Во всех задачах над проектом укажи `input.project_id`: путь репозитория Worker берёт у Development.

| Тип | Поля `input` | Результат |
| --- | --- | --- |
| `echo` | `text` | Тот же текст; для проверки очереди |
| `git_status` | — | Ветка (`null` при detached HEAD), upstream, отставание, `dirty` |
| `git_diff` | необязательные `from_ref`, `to_ref` | `staged`, `unstaged`, `untracked`; флаги `truncated` при выводе больше 64 КиБ |
| `git_log` | `limit` 1–100 (20) | `commits`: хеш, время и имя автора, тема |
| `git_branches` | необязательный `base` | Локальные и удалённые ветки; с `base` — кандидаты на удаление, слитые в неё |
| `git_stashes` | необязательный `index` | Записи stash или diff выбранной |
| `git_merge_state` | — | Конфликтующие файлы и `ready_for_commit` |
| `git_verify_merge` | — | Проверка решённого слияния для Workflow |
| `git_write` | `action`, `confirmed: true` и аргументы действия | Запись в репозиторий, см. ниже |
| `project_env` | — | Сверка `.env` с шаблонами `.env.example`, `.env.sample`, `.env.template`, `.env.dist` |
| `project_env_set` | `template`, `values`, `confirmed: true` | Записать недостающие значения в `.env` рядом с шаблоном |
| `project_env_capture` | `name` или `env_set_id`, `confirmed: true`, необязательный `target` | Сохранить `.env` проекта набором в Credentials |
| `project_env_apply` | `env_set_id`, `confirmed: true`, необязательный `target` | Записать набор из Credentials в файл проекта |
| `code_folders` | необязательный `path` | Папки с кодом или подпапки `path` с признаком репозитория |
| `repository_info` | `path` | `repository`, `remote` (без логина и токена), `default_branch` |

Список типов — `WorkerTask` в `services/common/queue_contract.py`; из него генерируется контракт
Go (`services/common_go/task`).

### Действия `git_write`

| `action` | Поля `input` | Действие |
| --- | --- | --- |
| `branch_create` | `branch`, `start_ref` (`HEAD`) | Создать локальную ветку |
| `switch` | `branch` | Переключить ветку при чистом рабочем дереве |
| `branch_delete` | `branch`, `base`, `expected_hash` | Удалить слитую ветку через `git branch -d` |
| `fetch` | — | Получить обновления remote |
| `pull` | `expected_branch` | `git pull --ff-only` чистой текущей ветки с upstream |
| `merge` | `branch`, `expected_branch` | Слияние с остановкой перед ручным коммитом |
| `merge_abort` | — | Отменить незавершённое слияние |
| `stash_create` | `message`, `include_untracked` | Сохранить изменения |
| `stash_apply`, `stash_pop`, `stash_drop` | `index`, `expected_hash` | Применить, применить с удалением, удалить |
| `push` | `branch` (текущая), `remote` (`origin`), `set_upstream` | Отправить текущую ветку без перезаписи |

Исход записи — `completed`, `conflict` или `awaiting_manual_commit`; при конфликте смотри
`result.state.files`.

## Правила безопасности

- Запись разрешена, только если в окружении `GIT_ALLOW_WRITE=1` и в задаче есть
  `confirmed: true`. Workflow не даёт подставлять аргументы записи из результата другого шага.
- `main`, `master` и ветки из `GIT_PROTECTED_BRANCHES` не удаляются и не отправляются. Push только
  текущей ветки, совпадающей с подтверждённой, без force.
- Пути вне папок с кодом и пути с `..` отклоняются; регистр буквы диска и вид слэшей не важны.
- Запись в разные репозитории идёт параллельно, в один — по одной операции. UUID операции
  резервируется в `.git/octopus-operations` перед записью; если ответ потерян, проверь состояние
  Git перед новой задачей.
- SSH: стандартные ключи без пароля из `GIT_SSH_DIR`, `config` хоста не читается, сервер
  проверяется только по `known_hosts` хоста (`StrictHostKeyChecking=yes`), незнакомый сервер
  отклоняется. Интерактивный ввод пароля отключён (`GIT_TERMINAL_PROMPT=0`, `BatchMode`).
- `.env`: файлы больше 256 КиБ, символические ссылки и пути вне репозитория не читаются; файл
  заменяется целиком за один шаг, новый создаётся с правами `0600`. В ответ попадают только имена
  переменных. Значения наборов идут напрямую между Worker и Credentials, их нет ни в очереди, ни
  во входе и результате задачи.
- Git читает репозитории хоста с `core.autocrlf` из `GIT_HOST_AUTOCRLF` и сверяет файлы по времени
  и размеру, поэтому CRLF не считается изменением.

## Настройки

| Переменная | По умолчанию | Назначение |
| --- | --- | --- |
| `CODE_ROOT_1..3` (корневой `.env`) | заглушки `.code-roots/N` | Папки с кодом хоста; Compose передаёт их в `GIT_CODE_ROOTS` через `;` |
| `GIT_ALLOW_WRITE` | `1` в Compose | Разрешить запись |
| `GIT_PROTECTED_BRANCHES` | — | Дополнительные защищённые ветки |
| `GIT_HOST_AUTOCRLF` | `true` | Окончания строк репозиториев хоста |
| `GIT_SSH_DIR` (корневой `.env`) | заглушка | Каталог ключей и `known_hosts` хоста |
| `GIT_COMMAND_SECONDS` | 20 в Compose | Бюджет Git-команд одной задачи |
| `DEVELOPMENT_URL`, `CREDENTIALS_URL` | адреса сервисов | Источник проектов и наборов env |
| `GIT_CODE_ROOT_HOST`, `GIT_CODE_ROOT`, `GIT_PROJECT_PATH` | — | Запуск без Compose: одна папка или один проект |

После смены папок перезапусти Worker: `docker compose up -d execution-worker`.

## Тесты

`tests/test_execution_worker.py`, `test_worker_repositories.py`, `test_code_folders.py`,
`test_project_env.py`, `test_env_sets.py`; сквозной `test_workflow_git_compose.py` со стендом из
`tests/compose.workflow-git.yaml`.
