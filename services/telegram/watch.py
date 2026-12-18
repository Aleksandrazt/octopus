"""
Сервис просмотра: страница с плеером и видео по подписанной ссылке из бота

Это единственная часть «Осьминога», открытая в домашнюю сеть. Без действующей ссылки
сервис отвечает 404 и больше ничего не умеет: остальные разделы по сети недоступны.
"""

from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from html import escape
from http import HTTPStatus
from typing import Final
from zoneinfo import ZoneInfo

import httpx
from fastapi import APIRouter, FastAPI, HTTPException, Request, Response
from fastapi.responses import HTMLResponse, StreamingResponse
from starlette.background import BackgroundTask

from services.common.health import health_router
from services.telegram.config import WatchConfig
from services.telegram.watch_links import WatchGrant, WatchTokens

SERVICE_NAME: Final = "telegram-watch"
# Плеер читает видео кусками и может надолго встать на паузу: ждём кусок, а не весь файл
UPSTREAM_TIMEOUT: Final = httpx.Timeout(10.0, read=120.0)
# Заголовки ответа трекера, без которых не работают перемотка и докачка
PASSED_HEADERS: Final = (
    "content-type",
    "content-length",
    "content-range",
    "accept-ranges",
    "last-modified",
    "etag",
)
PRIVATE_HEADERS: Final = {
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "X-Robots-Tag": "noindex, nofollow",
}
EXPIRED_PAGE: Final = """<!doctype html>
<html lang="ru"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Ссылка не действует</title></head>
<body style="font-family:system-ui;background:#111;color:#ddd;padding:2rem">
<p>Ссылка устарела или неверна. Попроси бота прислать файл ещё раз.</p></body></html>"""
TRACKER_OFF: Final = "Трекер не подключён"
TRACKER_OFF_PAGE: Final = f"""<!doctype html>
<html lang="ru"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>{TRACKER_OFF}</title></head>
<body style="font-family:system-ui;background:#111;color:#ddd;padding:2rem">
<p>{TRACKER_OFF}: файлы смотреть неоткуда.</p></body></html>"""


def attribute_safe(value: object) -> str:
    """
    Текст, безопасный и в содержимом HTML, и в значении атрибута в кавычках
    """
    return escape(str(value), quote=True)


def watch_page(file_url: str, grant: WatchGrant, zone: ZoneInfo) -> str:
    """
    Страница с плеером для видео или ссылкой на скачивание для остальных файлов

    Ссылка на файл полная, с адресом компьютера: её копируют в VLC на телефоне.
    file_url уже экранирован для атрибута, название экранируется здесь.
    """
    title = attribute_safe(grant.title)
    until = grant.expires_at.astimezone(zone).strftime("%d.%m %H:%M")
    player = (
        f'<video src="{file_url}" controls autoplay playsinline preload="metadata"'
        ' style="width:100%;max-height:80vh;background:#000"></video>'
        if grant.video
        else ""
    )
    return f"""<!doctype html>
<html lang="ru"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>{title}</title></head>
<body style="font-family:system-ui;background:#111;color:#ddd;margin:0;padding:1rem">
<h1 style="font-size:1.1rem;margin:0 0 .75rem">{title}</h1>
{player}
<p style="font-size:.9rem;line-height:1.5">
<a style="color:#7cc4ff" href="{file_url}" download>Скачать файл</a> ·
ссылка на файл для VLC или другого плеера: <code style="word-break:break-all">{file_url}</code>
</p>
<p style="font-size:.8rem;color:#888">Ссылка действует до {until}. Видео идёт с компьютера:
он должен быть включён, а телефон — в той же сети или в общем VPN.</p>
</body></html>"""


def create_watch_app(
    tokens: WatchTokens | None,
    tracker_url: str,
    zone: ZoneInfo,
    transport: httpx.AsyncBaseTransport | None = None,
) -> FastAPI:
    """
    Приложение просмотра; без ключа подписи все ссылки недействительны

    Без адреса трекера действующая ссылка получает 503: файлы брать неоткуда.
    """

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncGenerator[None]:
        """
        Один HTTP-клиент трекера на всё время работы
        """
        async with httpx.AsyncClient(transport=transport) as http:
            app.state.http = http
            yield

    def grant_for(token: str) -> WatchGrant | None:
        """
        Разрешение по ссылке или None: чужая подпись, мусор и истёкший срок неотличимы
        """
        return tokens.verify(token) if tokens is not None else None

    router = APIRouter()

    @router.get("/watch/{token}", response_class=HTMLResponse)
    async def page(token: str, request: Request) -> HTMLResponse:
        """
        Страница просмотра
        """
        grant = grant_for(token)
        if grant is None:
            return HTMLResponse(EXPIRED_PAGE, HTTPStatus.NOT_FOUND, headers=PRIVATE_HEADERS)
        if not tracker_url:
            return HTMLResponse(
                TRACKER_OFF_PAGE, HTTPStatus.SERVICE_UNAVAILABLE, headers=PRIVATE_HEADERS
            )
        file_url = attribute_safe(request.url_for("watch_file", token=token))
        return HTMLResponse(watch_page(file_url, grant, zone), headers=PRIVATE_HEADERS)

    @router.api_route("/watch/{token}/file", methods=["GET", "HEAD"], name="watch_file")
    async def file(token: str, request: Request) -> Response:
        """
        Файл из трекера потоком; Range передаётся трекеру, поэтому работает перемотка
        """
        grant = grant_for(token)
        if grant is None:
            raise HTTPException(HTTPStatus.NOT_FOUND)
        if not tracker_url:
            raise HTTPException(HTTPStatus.SERVICE_UNAVAILABLE, TRACKER_OFF)
        upstream = await open_upstream(request.app.state.http, tracker_url, grant, request)
        headers = {
            name: upstream.headers[name] for name in PASSED_HEADERS if name in upstream.headers
        }
        headers |= PRIVATE_HEADERS
        if request.method == "HEAD":
            await upstream.aclose()
            return Response(status_code=upstream.status_code, headers=headers)
        return StreamingResponse(
            upstream.aiter_raw(),
            status_code=upstream.status_code,
            headers=headers,
            background=BackgroundTask(upstream.aclose),
        )

    app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
    app.include_router(health_router(SERVICE_NAME))
    app.include_router(router)
    return app


async def open_upstream(
    http: httpx.AsyncClient, tracker_url: str, grant: WatchGrant, request: Request
) -> httpx.Response:
    """
    Открыть поток файла в трекере; готовое видео — в версии для браузера
    """
    tail = "stream" if grant.video else "content"
    headers = {"range": request.headers["range"]} if "range" in request.headers else {}
    upstream_request = http.build_request(
        "GET",
        f"{tracker_url}/tracker/media/{grant.media_id}/{tail}",
        headers=headers,
        timeout=UPSTREAM_TIMEOUT,
    )
    try:
        upstream = await http.send(upstream_request, stream=True)
    except httpx.RequestError:
        raise HTTPException(HTTPStatus.BAD_GATEWAY, "Трекер недоступен") from None
    if upstream.status_code in (HTTPStatus.OK, HTTPStatus.PARTIAL_CONTENT):
        return upstream
    await upstream.aclose()
    status = upstream.status_code
    if status == HTTPStatus.REQUESTED_RANGE_NOT_SATISFIABLE:
        raise HTTPException(status)
    raise HTTPException(HTTPStatus.NOT_FOUND)


def app_from_env() -> FastAPI:
    """
    Приложение по окружению контейнера: ключ подписи из тома секретов и адрес трекера
    """
    config = WatchConfig.from_env()
    return create_watch_app(
        WatchTokens(config.link_key.encode()) if config.link_key else None,
        config.tracker_url,
        ZoneInfo(config.time_zone),
    )
