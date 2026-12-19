# Credentials — учётные данные

Зашифрованное хранилище паролей, ключей, токенов, вебхуков, данных серверов и ссылок, а также
наборы `.env` проектов. Пользователь работает с ним в разделе «Учётные данные», другие сервисы
получают значения по машинному ключу. Раздел Web UI «Учётные данные».

## Место в стенде

| Параметр | Значение |
| --- | --- |
| Код | `services/credentials` |
| Сервис Compose | `credentials`, порт 8000 внутри сети |
| Сети | `secrets-access` (только потребители), `credentials-database` (отдельная сеть к PostgreSQL) |
| Тома | `secrets-credentials`: пароль роли, мастер-ключи `credentials_keys`, токены сервисов `credentials_service_tokens` |
| Данные | Схема `credentials`: `secrets`, `env_sets`, `access_events` |
| Вызывают | Gateway (пользовательский API), Development, Planner, Telegram, Execution Worker |
| Вызывает | — |

Credentials не входит в общие сети `apps` и `database`: видеть его могут только сервисы, которым
он нужен.

## API

### Пользовательские маршруты

Доступны только с токеном Gateway; другой сервис получает `403`, запрос без токена — `401`.

| Метод и путь | Результат |
| --- | --- |
| `POST /credentials` | `name`, `kind`, `value`; необязательны `group`, `source`, `username`, `url`, `notes`, `fields`, `key`, `allowed_services`. Ссылка (`link`) без `value`, но с `url` |
| `GET /credentials` | Метаданные без значений; `search` по названию, логину, адресу, источнику и доп. полям, отборы `kind`, `group`, `key` |
| `GET`, `PATCH /credentials/{id}` | Метаданные и изменение; новое `value` перешифровывается |
| `POST /credentials/{id}/reveal` | Расшифрованное значение |
| `POST /credentials/bulk-delete` | Удаление |
| `GET /credentials/groups` | Группы с числом записей |
| `GET /credentials/export` | Все записи с открытыми значениями, формат `octopus.credentials` |
| `POST /credentials/export/encrypted` | То же, зашифровано паролем (`octopus.credentials.encrypted`) |
| `POST /credentials/import`, `POST /credentials/import/encrypted` | Импорт файла экспорта; ответ `{"created": n, "updated": m}` |
| `GET`, `POST /credentials/env-sets` | Наборы env проекта (`?project_id=`): `id`, `name`, `project_id`, `target`, `keys`; создание с `content`, `409` при повторе названия |
| `GET`, `PATCH /credentials/env-sets/{id}` | Набор без значений, изменение `name`, `target`, `content` |
| `POST /credentials/env-sets/{id}/reveal` | Содержимое набора |
| `POST /credentials/env-sets/bulk-delete` | Удаление наборов |

### Внутренние маршруты

Gateway их не проксирует.

| Метод и путь | Кто вызывает | Результат |
| --- | --- | --- |
| `GET /internal/secrets/{key}` | Сервис из `allowed_services` записи | `{"value", "username", "fields"}` |
| `POST /internal/env-sets`, `GET`, `PUT /internal/env-sets/{id}?project_id=&include_content=` | Только Execution Worker | Сохранение и выдача набора своего проекта |

## Шифрование и доступ

- Значения шифруются AES-256-GCM с 12-байтовым nonce; UUID записи входит в аутентифицируемые
  данные, поэтому шифротекст нельзя перенести в другую запись. Наборы env шифруются в отдельном
  домене и не расшифровываются как записи.
- Мастер-ключи — `CREDENTIALS_KEYS` или файл `credentials_keys` вида `k2:<новый>,k1:<старый>`.
  Первый ключ шифрует, остальные только расшифровывают; при замене значение перешифровывается.
  Встретив незнакомый ключ (например, после импорта архива), сервис перечитывает файл ключей.
- Токены сервисов сравниваются за постоянное время. Gateway и Execution Worker не получают
  значения обычных записей через `/internal/secrets`, даже если указаны в `allowed_services`.
- Ответы с открытыми значениями, включая экспорт, помечены `Cache-Control: no-store`. Значения
  принимаются как `SecretStr`, не попадают в списки и журналы. Доп. поля `fields` хранятся
  открыто, поэтому секрет кладут только в `value`.
- Журнал доступа `access_events` записывает показ, экспорт и выдачу сервисам (кто, что, разрешено
  ли) без значений и хранится `CREDENTIALS_ACCESS_LOG_DAYS` дней.

Ключ для своего значения `CREDENTIALS_KEYS`:

```powershell
.\.venv\Scripts\python.exe -c "import base64,os;print('k1:'+base64.urlsafe_b64encode(os.urandom(32)).decode())"
```

## Правила

- Виды `kind`: `password`, `api_key`, `token`, `session`, `note`, `webhook`, `server`, `custom`,
  `link`.
- Пределы: значение до 64 КиБ, до 50 доп. полей по 4096 символов, импорт до 5000 записей, набор
  env до 256 КиБ. Путь набора — `.env` или `.env.<имя>`, без `..` и `.git`.
- Импорт идёт одной транзакцией: запись с машинным ключом заменяет запись с тем же ключом, запись
  без ключа — запись с тем же названием в той же группе, остальные создаются. Ошибка в любой
  записи отменяет импорт.

## Настройки

| Переменная | По умолчанию | Назначение |
| --- | --- | --- |
| `CREDENTIALS_KEYS` / `CREDENTIALS_KEYS_FILE` | файл из тома | Мастер-ключи; непустая переменная важнее файла |
| `SERVICE_TOKENS` / `SERVICE_TOKENS_FILE` | файл из тома | Токены сервисов `сервис:токен,...` |
| `CREDENTIALS_ACCESS_LOG_DAYS` | 365 | Срок хранения журнала доступа |

Мастер-ключ лежит только в томе `secrets`; без него значения не расшифровать. Модель угроз — в
[архитектуре](../architecture.md#безопасность).

## Тесты

`tests/test_credentials.py`, `test_env_sets.py`, `test_service_secrets.py`, `test_gateway_security.py`.
