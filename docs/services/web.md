# Web — веб-интерфейс

Одностраничное приложение на React 19, TypeScript и Vite. Все запросы идут в Gateway через
`/api`. Устройство кода, библиотека компонентов и тесты описаны в
[README фронтенда](../../frontend/README.md).

## Место в стенде

| Параметр | Значение |
| --- | --- |
| Код | `frontend` |
| Образ | `frontend/Dockerfile`: сборка на Node 24, раздача `nginx-unprivileged` на порту 8080 |
| Сервис Compose | `web`, `127.0.0.1:3000` на хосте; входит в ядро стенда |
| Сети | `frontend` (только Gateway), `web-outside` (публикация порта) |
| Зависит от | `gateway` (healthy) |

## nginx

- Отдаёт сборку и передаёт `/api/*` в `http://gateway:8000` без префикса.
- Принимает только хосты `localhost` и `127.0.0.1`; чужой `Host` получает `444` (защита от DNS
  rebinding).
- Тело обычного запроса — до 25 МБ. Загрузки идут без буферизации со своими пределами: видео
  дневника 520 МБ, медиа трекера 101 ГБ, архивы переноса 100 ГБ. Выдача файлов и картинок
  идёт потоком и передаёт `Range`.
- Заголовки безопасности (`nginx/security-headers.conf`): CSP с `self`, `nosniff`,
  `Referrer-Policy: no-referrer`, `X-Frame-Options: DENY`.
- `/assets/` кешируется на год, `index.html` — без кеша.
- После пересборки чанков прежней сборки нет. Если вкладка открыта со старой, при переходе в
  раздел страница один раз перезагружается сама; если не помогло, показывает ошибку с кнопкой.

## Разделы и адреса

| Пункт меню | Адрес | Сервисы |
| --- | --- | --- |
| Разработка | `/development/tasks`, `/plan`, `/git`, `/env`, `/repos` | development |
| Проекты | `/projects`, `/projects/:id/plans`, `/projects/:id/bugs` | roadmap |
| План дня | `/planner/:date?` | planner |
| Заметки и публикации | `/notes`, `/publications` | notes, publications |
| Дневник | `/diary`, `/diary/day/:date`, `/diary/photos`, `/diary/progress` | diary |
| Личный музей | `/museum`, `/museum/works/:id`, `/museum/halls` | museum |
| Мудборды | `/diary/moodboards`, `/diary/moodboards/:folderId` — вкладка дневника; `/moodboards` ведёт на неё, а без Diary открывает отдельный раздел | moodboards |
| Здоровье и уход | `/care`, `/care/skin`, `/care/medicines`, `/care/prescriptions`, `/care/recipes` | care |
| Фото и видео | `/media/:tool?` | — |
| Трекер | `/tracker/:shelfId?` | tracker |
| Покупки | `/wishlist` | wishlist |
| Учётные данные | `/credentials` | credentials |
| Командный центр | `/center/plans`, `/bugs`, `/logs`, `/transfer` | roadmap, gateway, exporter |

Реестр разделов — `frontend/src/app/sections.ts`. Старые адреса `/roadmap`, `/telegram`,
`/exporter`, `/workflow/*` и `/development/runs/*` перенаправляются на новые.

## Разработка интерфейса

Нужен Node.js 22 или новее.

```powershell
Set-Location frontend
npm install
npm run dev:mock
```

`dev:mock` работает без стенда на поддельном API, `npm run dev` ходит в Gateway на
`http://127.0.0.1:8000` через прокси Vite (адрес меняет `GATEWAY_URL`).
