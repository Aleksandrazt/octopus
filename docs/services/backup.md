# Backup — резервные копии

Одноразовый сервис, который делает зашифрованную копию всего стенда и восстанавливает её.
Как пользоваться, ежедневная задача и формат файла — в [backup.md](../backup.md).

## Место в стенде

| Параметр | Значение |
| --- | --- |
| Код | `services/backup`, общий формат — `services/common/backup_format` |
| Образ | `services/images/backup/Dockerfile`: PostgreSQL 18 и Python; работает от root, чтобы заменять файлы в томах |
| Сервис Compose | `backup`, профиль `tools`: со стендом не запускается, только командой |
| Сети | `database` |
| Тома | `BACKUP_DIR` (`./backups`) → `/backups`; `secrets` (запись); тома файлов разделов в `/var/lib/octopus/volumes/<раздел>` |
| Ресурсы | `BACKUP_MEM_LIMIT=1g`, `BACKUP_CPUS=1`, `BACKUP_PIDS_LIMIT=128` |

## Команды

```powershell
docker compose run --rm backup create
docker compose run --rm backup list
docker compose run --rm backup verify latest
docker compose run --rm backup restore latest
```

Под Windows те же действия выполняет `scripts/windows/backup-octopus.ps1` (`-Install`,
`-Uninstall`, `-Verify`, `-Restore`).

## Что делает

- `create`: `pg_dump --format=custom`, том `secrets` и тома файлов разделов в один файл
  `octopus-ГГГГММДД-ЧЧММСС.cbak`, зашифрованный AES-256-GCM с ключом из пароля (scrypt).
  Хранится `BACKUP_KEEP` последних копий.
- `restore`: сначала расшифровывает и проверяет копию целиком, затем задаёт ролям пароли из
  копии, пересоздаёт базу через `pg_restore --single-transaction`, кладёт секреты и заменяет
  файлы разделов через временный каталог. Спрашивает «да», без терминала нужен `--yes`. Пока к
  базе подключены сервисы, отказывает.
- Redis, тома `secrets-<сервис>` и `tracker_media` в копию не входят.

## Настройки

| Переменная | По умолчанию | Назначение |
| --- | --- | --- |
| `BACKUP_PASSPHRASE` / `BACKUP_PASSPHRASE_FILE` | — | Пароль копий, не короче 12 символов |
| `BACKUP_DIR` | `./backups` | Папка копий на хосте |
| `BACKUP_KEEP` | 14 | Сколько копий хранить |

## Тесты

`tests/test_backup.py`.
