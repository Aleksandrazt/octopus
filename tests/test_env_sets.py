"""
Наборы env проектов: хранение в Credentials, доступ Worker и задачи снимка и записи
"""

import io
import json
import os
import shutil
from base64 import urlsafe_b64encode
from email.message import Message
from urllib.error import HTTPError
from urllib.request import Request
from uuid import UUID, uuid4

import httpx
import pytest
from fastapi.testclient import TestClient
from pydantic import ValidationError
from sqlalchemy import create_engine, text

from services.common.constant.enums import Service
from services.common.db.config import database_url
from services.common.queue_contract import WorkerTask
from services.credentials.access_policy import ServiceAccess
from services.credentials.cipher import CipherError, SecretCipher
from services.credentials.env_set_service import ENV_SET_DOMAIN
from services.credentials.main import app
from services.credentials.schema.env_set import CreateEnvSet, UpdateEnvSet, env_keys
from services.execution_worker import env_sets
from services.execution_worker.config import WorkerConfig
from services.execution_worker.env_sets import CredentialsEnvSets
from services.execution_worker.lazy_secret import LazySecret
from services.gateway.dependencies import GatewayDependencies
from services.gateway.main import app as gateway_app
from tests.postgres import migrate_service
from tests.test_execution_worker import LocalProjects, git, submit, worker_app
from tests.test_gateway_health import gateway_client  # noqa: F401
from tests.test_gateway_personal import upstream_response

KEY = urlsafe_b64encode(b"e" * 32).decode()
WORKER_TOKEN = "execution-worker-test-token"
LOOKUP_SECONDS = 3
PUBLICATIONS_TOKEN = "publications-test-token"
GATEWAY_TOKEN = "gateway-test-token"
# Пустой заголовок заменяет токен Gateway, который клиент отправляет по умолчанию
NO_TOKEN = {"Authorization": ""}
SECRET = "очень-секретный-пароль"
CONTENT = f"""\
# База
DB_HOST=localhost
export DB_PASSWORD='{SECRET}'

DB_HOST=override
EMPTY=
"""
ENV_SET_ID = "00000000-0000-0000-0000-0000000000e5"


def test_env_keys_follow_file_order_without_comments_and_repeats():
    """
    Имена берутся по порядку файла, export поддерживается, повторы и мусор пропускаются
    """
    assert env_keys(CONTENT + "not a variable\n# HIDDEN=1\n") == [
        "DB_HOST",
        "DB_PASSWORD",
        "EMPTY",
    ]


@pytest.mark.parametrize(
    "target",
    ["/etc/passwd", "../.env", "a/../../.env", ".git/config", "C:/x/.env", "a\\.env", "dir/", "."],
)
def test_create_rejects_unsafe_targets(target):
    """
    Путь файла должен оставаться внутри репозитория и не вести в .git
    """
    with pytest.raises(ValidationError):
        CreateEnvSet(name="n", project_id=uuid4(), target=target, content="")


@pytest.mark.parametrize("target", ["package.json", "src/settings.py", "api/.envrc", "x.env"])
def test_create_and_update_reject_non_env_files(target):
    """
    Набор пишется только в файл .env или .env.<имя>, как требует Execution Worker
    """
    with pytest.raises(ValidationError, match=r"\.env или \.env\.<имя>"):
        CreateEnvSet(name="n", project_id=uuid4(), target=target, content="")
    with pytest.raises(ValidationError, match=r"\.env или \.env\.<имя>"):
        UpdateEnvSet(target=target)


@pytest.mark.parametrize("target", [".env", "api/.env.dev", "web/.ENV.Local", ".env.test-2"])
def test_create_accepts_env_files(target):
    """
    Корневой и вложенный .env и варианты .env.<имя> без учёта регистра принимаются
    """
    assert CreateEnvSet(name="n", project_id=uuid4(), target=target, content="").target == target


def test_create_limits_content_and_defaults_target():
    """
    Путь по умолчанию — .env, содержимое не больше 256 КиБ
    """
    record = CreateEnvSet(name=" dev ", project_id=uuid4(), target="api/.env", content="A=1")
    assert (record.name, record.target) == ("dev", "api/.env")
    assert CreateEnvSet(name="n", project_id=uuid4(), content="").target == ".env"
    with pytest.raises(ValidationError):
        CreateEnvSet(name="n", project_id=uuid4(), content="x" * (256 * 1024 + 1))
    assert UpdateEnvSet().model_fields_set == set()


def test_worker_token_reads_only_env_sets():
    """
    Токен Worker не открывает обычные записи, а токен Publications — наборы env
    """
    access = ServiceAccess.from_setting(
        f"execution-worker:{WORKER_TOKEN},publications:{PUBLICATIONS_TOKEN}"
    )
    worker = access.identify(WORKER_TOKEN)
    assert worker == Service.EXECUTION_WORKER
    assert not access.allows(worker, ["execution-worker"])
    assert access.reads_env_sets(worker)
    assert not access.reads_env_sets(Service.PUBLICATIONS)


@pytest.fixture(scope="module")
def migrated_postgres():
    """
    Подготовить схему Credentials в тестовой базе
    """
    migrate_service("credentials", "credentials")


@pytest.fixture
async def client(migrated_postgres, monkeypatch):
    """
    Запустить Credentials с тестовым ключом и токенами Worker, Publications и Gateway

    Клиент по умолчанию ходит с токеном Gateway, как пользовательские запросы стенда.
    """
    monkeypatch.setenv("CREDENTIALS_KEYS", f"k1:{KEY}")
    monkeypatch.setenv(
        "SERVICE_TOKENS",
        f"execution-worker:{WORKER_TOKEN},publications:{PUBLICATIONS_TOKEN},"
        f"gateway:{GATEWAY_TOKEN}",
    )
    async with (
        app.router.lifespan_context(app),
        httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app),
            base_url="http://test",
            headers=bearer(GATEWAY_TOKEN),
        ) as client,
    ):
        yield client


def bearer(token: str) -> dict[str, str]:
    """
    Заголовок авторизации сервиса
    """
    return {"Authorization": f"Bearer {token}"}


def stored_row(env_set_id: str) -> tuple[bytes, list[str]]:
    """
    Прочитать шифротекст и открытые имена набора напрямую из базы
    """
    engine = create_engine(database_url())
    try:
        with engine.connect() as connection:
            row = connection.execute(
                text("SELECT ciphertext, keys FROM credentials.env_sets WHERE id = :id"),
                {"id": env_set_id},
            ).one()
    finally:
        engine.dispose()
    return bytes(row.ciphertext), list(row.keys)


@pytest.mark.anyio
async def test_legacy_non_env_target_stays_readable(client):
    """
    Набор, сохранённый до правила .env, читается и переименовывается, но новый путь проверяется
    """
    body = {"name": "legacy", "project_id": str(uuid4()), "content": CONTENT}
    created = await client.post("/credentials/env-sets", json=body)
    env_set_id = created.json()["id"]
    engine = create_engine(database_url())
    try:
        with engine.begin() as connection:
            connection.execute(
                text("UPDATE credentials.env_sets SET target = 'config.json' WHERE id = :id"),
                {"id": env_set_id},
            )
    finally:
        engine.dispose()
    try:
        url = f"/credentials/env-sets/{env_set_id}"
        assert (await client.get(url)).json()["target"] == "config.json"
        listed = await client.get(
            "/credentials/env-sets", params={"project_id": body["project_id"]}
        )
        assert listed.json()["items"][0]["target"] == "config.json"
        assert (await client.patch(url, json={"name": "renamed"})).status_code == 200
        refused = await client.patch(url, json={"target": "config.json"})
        assert refused.status_code == 422 and ".env или .env.<имя>" in refused.text
    finally:
        await client.post("/credentials/env-sets/bulk-delete", json=[env_set_id])


@pytest.mark.anyio
async def test_env_set_api_roundtrip(client):
    """
    Создать, перечислить, изменить, раскрыть и удалить набор; значения только в reveal
    """
    project_id = str(uuid4())
    body = {"name": "local", "project_id": project_id, "content": CONTENT}
    created = await client.post("/credentials/env-sets", json=body)
    assert created.status_code == 201, created.text
    env_set_id = created.json()["id"]
    second = await client.post(
        "/credentials/env-sets", json={**body, "name": "a-stage", "target": "api/.env"}
    )
    other = await client.post("/credentials/env-sets", json={**body, "project_id": str(uuid4())})
    assert other.status_code == 201

    ciphertext, keys = stored_row(env_set_id)
    assert SECRET.encode() not in ciphertext and b"DB_HOST" not in ciphertext
    assert keys == ["DB_HOST", "DB_PASSWORD", "EMPTY"]

    listing = await client.get("/credentials/env-sets", params={"project_id": project_id})
    items = listing.json()["items"]
    assert [item["name"] for item in items] == ["a-stage", "local"]
    assert items[1]["target"] == ".env" and items[1]["keys"] == keys
    assert set(items[1]) == {
        "id",
        "name",
        "project_id",
        "target",
        "keys",
        "created_at",
        "updated_at",
    }
    assert SECRET not in listing.text

    assert (await client.post("/credentials/env-sets", json=body)).status_code == 409
    renamed = await client.patch(f"/credentials/env-sets/{env_set_id}", json={"name": "a-stage"})
    assert renamed.status_code == 409

    patched = await client.patch(
        f"/credentials/env-sets/{env_set_id}", json={"content": "NEW=1\n", "target": "web/.env"}
    )
    assert patched.json()["status"] == "ok"
    read = (await client.get(f"/credentials/env-sets/{env_set_id}")).json()
    assert (read["keys"], read["target"], read["name"]) == (["NEW"], "web/.env", "local")
    revealed = await client.post(f"/credentials/env-sets/{env_set_id}/reveal")
    assert revealed.json() == {"content": "NEW=1\n"}
    assert revealed.headers["cache-control"] == "no-store"

    missing = str(uuid4())
    assert (await client.get(f"/credentials/env-sets/{missing}")).status_code == 404
    assert (await client.patch(f"/credentials/env-sets/{missing}", json={})).status_code == 404
    assert (await client.post(f"/credentials/env-sets/{missing}/reveal")).status_code == 404

    deleted = await client.post(
        "/credentials/env-sets/bulk-delete",
        json=[env_set_id, second.json()["id"], other.json()["id"], missing],
    )
    assert deleted.json() == {"deleted": 3}


@pytest.mark.anyio
async def test_internal_env_set_routes_accept_only_worker_token(client):
    """
    Worker создаёт, заменяет и читает наборы; его токен не открывает обычные секреты
    """
    project_id = str(uuid4())
    body = {"name": "captured", "project_id": project_id, "content": CONTENT}

    assert (await client.post("/internal/env-sets", json=body, headers=NO_TOKEN)).status_code == 401
    gateway = await client.post("/internal/env-sets", json=body)
    assert gateway.status_code == 403
    refused = await client.post("/internal/env-sets", json=body, headers=bearer(PUBLICATIONS_TOKEN))
    assert refused.status_code == 403

    created = await client.post("/internal/env-sets", json=body, headers=bearer(WORKER_TOKEN))
    assert created.status_code == 201
    env_set_id = created.json()["id"]
    assert created.json()["keys"] == ["DB_HOST", "DB_PASSWORD", "EMPTY"]

    owner = {"project_id": project_id}
    read = await client.get(
        f"/internal/env-sets/{env_set_id}", params=owner, headers=bearer(WORKER_TOKEN)
    )
    assert read.json()["content"] == CONTENT
    assert read.headers["cache-control"] == "no-store"
    meta = await client.get(
        f"/internal/env-sets/{env_set_id}",
        params={**owner, "include_content": "false"},
        headers=bearer(WORKER_TOKEN),
    )
    assert meta.json()["target"] == ".env" and "content" not in meta.json()
    unscoped = await client.get(f"/internal/env-sets/{env_set_id}", headers=bearer(WORKER_TOKEN))
    assert unscoped.status_code == 422
    other_project = await client.get(
        f"/internal/env-sets/{env_set_id}",
        params={"project_id": str(uuid4())},
        headers=bearer(WORKER_TOKEN),
    )
    assert other_project.status_code == 404
    stranger = await client.get(
        f"/internal/env-sets/{env_set_id}", params=owner, headers=bearer(PUBLICATIONS_TOKEN)
    )
    assert stranger.status_code == 403

    replaced = await client.put(
        f"/internal/env-sets/{env_set_id}",
        json={"project_id": project_id, "content": "ONLY=1\n", "target": "api/.env"},
        headers=bearer(WORKER_TOKEN),
    )
    assert replaced.json()["keys"] == ["ONLY"]
    assert replaced.json()["target"] == "api/.env"
    foreign = await client.put(
        f"/internal/env-sets/{env_set_id}",
        json={"project_id": str(uuid4()), "content": "X=1\n"},
        headers=bearer(WORKER_TOKEN),
    )
    assert foreign.status_code == 404

    record_key = f"worker-test-{uuid4().hex[:8]}"
    secret = await client.post(
        "/credentials",
        json={
            "name": "Бот",
            "kind": "token",
            "key": record_key,
            "value": SECRET,
            "allowed_services": ["execution-worker", "publications"],
        },
    )
    assert secret.status_code == 201, secret.text
    denied = await client.get(f"/internal/secrets/{record_key}", headers=bearer(WORKER_TOKEN))
    assert denied.status_code == 403
    allowed = await client.get(
        f"/internal/secrets/{record_key}", headers=bearer(PUBLICATIONS_TOKEN)
    )
    assert allowed.json()["value"] == SECRET

    await client.post("/credentials/bulk-delete", json=[secret.json()["id"]])
    await client.post("/credentials/env-sets/bulk-delete", json=[env_set_id])


@pytest.mark.anyio
@pytest.mark.parametrize(
    ("method", "path"),
    [
        ("GET", "/credentials/env-sets"),
        ("POST", "/credentials/env-sets"),
        ("POST", "/credentials/env-sets/bulk-delete"),
        ("GET", f"/credentials/env-sets/{ENV_SET_ID}"),
        ("PATCH", f"/credentials/env-sets/{ENV_SET_ID}"),
        ("POST", f"/credentials/env-sets/{ENV_SET_ID}/reveal"),
    ],
)
async def test_gateway_forwards_env_set_routes(gateway_client, method, path):  # noqa: F811
    """
    Публичные маршруты наборов идут в Credentials по тому же пути
    """
    seen = {}

    def handle(request: httpx.Request) -> httpx.Response:
        """
        Сохранить запрос, пришедший в Credentials
        """
        seen["request"] = request
        return upstream_response(200, b"{}", {"content-type": "application/json"})

    async with httpx.AsyncClient(transport=httpx.MockTransport(handle)) as upstream:
        gateway_app.state.dependencies = GatewayDependencies(
            upstream, gateway_app.state.dependencies.urls
        )
        response = await gateway_client.request(method, path)

    assert response.status_code == 200
    assert seen["request"].url.host == "credentials.test"
    assert seen["request"].url.path == path


@pytest.mark.anyio
@pytest.mark.parametrize(
    ("method", "path"),
    [("GET", f"/internal/env-sets/{ENV_SET_ID}"), ("POST", "/internal/env-sets")],
)
async def test_gateway_hides_internal_env_set_routes(gateway_client, method, path):  # noqa: F811
    """
    Внутренние маршруты Worker через Gateway недоступны
    """
    assert (await gateway_client.request(method, path)).status_code in (404, 405)


class FakeCredentials:
    """
    Внутренние маршруты наборов env в памяти, доступные через httpx.MockTransport
    """

    def __init__(self) -> None:
        """
        Создать пустое хранилище и журнал запросов
        """
        self.sets: dict[str, dict] = {}
        self.requests: list[httpx.Request] = []

    def handle(self, request: httpx.Request) -> httpx.Response:
        """
        Ответить как Credentials на запрос Worker
        """
        self.requests.append(request)
        if request.headers.get("authorization") != f"Bearer {WORKER_TOKEN}":
            return httpx.Response(403)
        env_set_id = request.url.path.removeprefix("/internal/env-sets").strip("/")
        body = json.loads(request.content) if request.content else {}
        if request.method == "POST":
            if any(
                item["name"] == body["name"] and item["project_id"] == body["project_id"]
                for item in self.sets.values()
            ):
                return httpx.Response(409)
            env_set_id = str(uuid4())
            self.sets[env_set_id] = {"id": env_set_id, **body}
        stored = self.sets.get(env_set_id)
        if stored is None:
            return httpx.Response(404)
        owner = request.url.params.get("project_id") if request.method == "GET" else None
        if owner is not None and owner != stored["project_id"]:
            return httpx.Response(404)
        if request.method == "PUT":
            if stored["project_id"] != body["project_id"]:
                return httpx.Response(404)
            stored["content"] = body["content"]
            stored["target"] = body.get("target", stored["target"])
        payload = {**stored, "keys": env_keys(stored["content"])}
        if request.method != "GET" or request.url.params.get("include_content") == "false":
            payload.pop("content")
        return httpx.Response(201 if request.method == "POST" else 200, json=payload)

    def open_url(self, request: Request, timeout: float):
        """
        Выполнить запрос urllib через httpx.MockTransport и вернуть ответ как urlopen
        """
        with httpx.Client(transport=httpx.MockTransport(self.handle)) as client:
            response = client.request(
                request.get_method(),
                request.full_url,
                content=request.data,
                headers=dict(request.header_items()),
            )
        if response.is_error:
            raise HTTPError(request.full_url, response.status_code, "", Message(), None)
        return io.BytesIO(response.content)


@pytest.fixture
def credentials():
    """
    Поддельный сервис Credentials для клиента наборов Worker
    """
    return FakeCredentials()


def worker_store(fake: FakeCredentials) -> CredentialsEnvSets:
    """
    Клиент наборов Worker, который ходит в поддельный Credentials
    """
    return CredentialsEnvSets(
        "http://credentials.test", lambda: WORKER_TOKEN, LOOKUP_SECONDS, fake.open_url
    )


@pytest.fixture
def repository(tmp_path):
    """
    Пустой Git-репозиторий проекта
    """
    if shutil.which("git") is None:
        pytest.skip("Требуется Git CLI")
    git(tmp_path, "init", "-b", "main", "--template=")
    return tmp_path


PROJECT_ID = str(uuid4())


def run_task(
    credentials, repository, task: WorkerTask, payload: dict, *, allow_write: bool = True
) -> dict:
    """
    Выполнить задачу наборов env через HTTP-интерфейс Worker
    """
    config = WorkerConfig(project_path="/projects/demo", allow_write=allow_write)
    app = worker_app(config, LocalProjects(repository), worker_store(credentials))
    client = TestClient(app)
    return submit(client, task, {"project_id": PROJECT_ID, "confirmed": True, **payload})


def test_capture_creates_and_updates_set_without_values_in_result(repository, credentials):
    """
    Снимок .env уходит в Credentials, в результате задачи только имена переменных
    """
    (repository / ".env").write_text(CONTENT, encoding="utf-8", newline="")

    created = run_task(credentials, repository, WorkerTask.PROJECT_ENV_CAPTURE, {"name": "local"})

    assert created["status"] == "succeeded", created
    result = created["result"]
    assert result["name"] == "local" and result["target"] == ".env"
    assert result["keys"] == ["DB_HOST", "DB_PASSWORD", "EMPTY"]
    assert SECRET not in json.dumps(created)
    assert credentials.sets[result["env_set_id"]]["content"] == CONTENT

    (repository / "api").mkdir()
    (repository / "api" / ".env").write_text("ONLY=1\n", encoding="utf-8", newline="")
    updated = run_task(
        credentials,
        repository,
        WorkerTask.PROJECT_ENV_CAPTURE,
        {"env_set_id": result["env_set_id"], "target": "api/.env"},
    )
    assert updated["result"]["keys"] == ["ONLY"]
    assert updated["result"]["target"] == "api/.env"
    assert credentials.sets[result["env_set_id"]]["content"] == "ONLY=1\n"
    # Путь сохранён в наборе: подстановка без target пишет в тот же файл, а не в корень
    assert credentials.sets[result["env_set_id"]]["target"] == "api/.env"
    reads = [request for request in credentials.requests if request.method == "GET"]
    assert reads and all(r.url.params.get("include_content") == "false" for r in reads)

    duplicate = run_task(credentials, repository, WorkerTask.PROJECT_ENV_CAPTURE, {"name": "local"})
    assert duplicate["status"] == "failed" and "уже есть" in duplicate["error"]


@pytest.mark.parametrize(
    ("payload", "error"),
    [
        ({"name": "x", "confirmed": False}, "подтверждение"),
        ({}, "name"),
        ({"name": "x", "target": "../.env"}, "target"),
        ({"name": "x", "target": "/etc/passwd"}, "target"),
        ({"name": "x", "target": ".GIT/hooks/post-checkout"}, "target"),
        ({"name": "x", "target": "src/settings.py"}, ".env или .env.<имя>"),
        ({"name": "x", "target": "missing.env"}, ".env или .env.<имя>"),
        ({"name": "x", "target": ".env.missing"}, "нет"),
        ({"env_set_id": str(uuid4())}, "не найден"),
    ],
)
def test_capture_rejects_invalid_requests(repository, credentials, payload, error):
    """
    Без подтверждения, названия, с опасным путём или отсутствующим файлом снимок не делается
    """
    response = run_task(credentials, repository, WorkerTask.PROJECT_ENV_CAPTURE, payload)

    assert response["status"] == "failed"
    assert error in response["error"]
    assert not any(request.method == "POST" for request in credentials.requests)


@pytest.mark.skipif(os.name == "nt", reason="Символические ссылки требуют прав в Windows")
def test_capture_and_apply_refuse_symlinks(repository, credentials):
    """
    Файл-ссылка не читается и не заменяется
    """
    (repository / "real.env").write_text("A=1\n", encoding="utf-8", newline="")
    (repository / ".env").symlink_to(repository / "real.env")
    env_set_id = str(uuid4())
    credentials.sets[env_set_id] = {
        "id": env_set_id,
        "name": "n",
        "project_id": PROJECT_ID,
        "target": ".env",
        "content": "B=2\n",
    }

    captured = run_task(credentials, repository, WorkerTask.PROJECT_ENV_CAPTURE, {"name": "x"})
    applied = run_task(
        credentials, repository, WorkerTask.PROJECT_ENV_APPLY, {"env_set_id": env_set_id}
    )

    assert "символическая ссылка" in captured["error"]
    assert "символическая ссылка" in applied["error"]
    assert (repository / "real.env").read_text(encoding="utf-8") == "A=1\n"


def add_set(credentials: FakeCredentials, content: str, target: str = ".env") -> str:
    """
    Положить набор проекта в поддельный Credentials
    """
    env_set_id = str(uuid4())
    credentials.sets[env_set_id] = {
        "id": env_set_id,
        "name": f"set-{env_set_id[:8]}",
        "project_id": PROJECT_ID,
        "target": target,
        "content": content,
    }
    return env_set_id


def test_apply_writes_set_atomically_and_reports_only_names(repository, credentials):
    """
    Файл заменяется целиком без копий в репозитории, в результате прежние и новые имена
    """
    (repository / ".env").write_text("OLD=1\nDB_HOST=x\n", encoding="utf-8", newline="")
    env_set_id = add_set(credentials, CONTENT)

    response = run_task(
        credentials, repository, WorkerTask.PROJECT_ENV_APPLY, {"env_set_id": env_set_id}
    )

    assert response["status"] == "succeeded", response
    assert response["result"] == {
        "target": ".env",
        "keys": ["DB_HOST", "DB_PASSWORD", "EMPTY"],
        "written": True,
        "previous_keys": ["OLD", "DB_HOST"],
    }
    assert (repository / ".env").read_text(encoding="utf-8") == CONTENT
    assert sorted(path.name for path in repository.iterdir()) == [".env", ".git"]


def test_apply_creates_new_file_owner_only_in_set_target(repository, credentials):
    """
    Новый файл создаётся по пути набора с правами только для владельца
    """
    (repository / "api").mkdir()
    env_set_id = add_set(credentials, "PORT=9000\n", target="api/.env")

    response = run_task(
        credentials, repository, WorkerTask.PROJECT_ENV_APPLY, {"env_set_id": env_set_id}
    )

    env = repository / "api" / ".env"
    assert response["result"]["previous_keys"] == []
    assert env.read_text(encoding="utf-8") == "PORT=9000\n"
    if os.name != "nt":
        assert env.stat().st_mode & 0o777 == 0o600


@pytest.mark.parametrize(
    ("payload", "allow_write", "error"),
    [
        ({}, False, "GIT_ALLOW_WRITE"),
        ({"confirmed": False}, True, "разрешение записи"),
        ({"target": ".git/config"}, True, "target"),
        ({"target": "package.json"}, True, ".env или .env.<имя>"),
        ({"target": "api/.envrc"}, True, ".env или .env.<имя>"),
        ({"target": "nested/dir/.env"}, True, "Каталога"),
        ({"foreign": True}, True, "не найден"),
    ],
)
def test_apply_rejects_invalid_requests(repository, credentials, payload, allow_write, error):
    """
    Без разрешения записи, с опасным путём или чужим набором файл не пишется
    """
    env_set_id = add_set(credentials, "A=1\n")
    if payload.pop("foreign", False):
        credentials.sets[env_set_id]["project_id"] = str(uuid4())

    response = run_task(
        credentials,
        repository,
        WorkerTask.PROJECT_ENV_APPLY,
        {"env_set_id": env_set_id, **payload},
        allow_write=allow_write,
    )

    assert response["status"] == "failed"
    assert error in response["error"]
    assert not (repository / ".env").exists()


def test_worker_store_without_token_fails_clearly(monkeypatch, tmp_path):
    """
    Без токена Worker сообщает, что не подключён к Credentials, и ничего не отправляет
    """
    monkeypatch.delenv("CREDENTIALS_TOKEN", raising=False)
    monkeypatch.setenv("CREDENTIALS_TOKEN_FILE", str(tmp_path / "missing"))
    store = CredentialsEnvSets.from_env()

    with pytest.raises(env_sets.EnvSetError, match="не подключён"):
        store.read(UUID(ENV_SET_ID), uuid4())


def test_credentials_token_rereads_missing_file(tmp_path):
    """
    Пустой токен Credentials не запоминается: выпущенный позже токен подхватится без перезапуска
    """
    token_file = tmp_path / "token"
    token = LazySecret("CREDENTIALS_TOKEN", {"CREDENTIALS_TOKEN_FILE": str(token_file)})

    assert token() == ""
    token_file.write_text(WORKER_TOKEN, encoding="utf-8")
    assert token() == WORKER_TOKEN
    token_file.unlink()
    assert token() == WORKER_TOKEN


def test_worker_without_store_reports_missing_credentials(repository):
    """
    Worker, собранный без клиента Credentials, отвечает, что не подключён к нему
    """
    config = WorkerConfig(project_path="/projects/demo", allow_write=True)
    client = TestClient(worker_app(config, LocalProjects(repository)))

    response = submit(
        client,
        WorkerTask.PROJECT_ENV_CAPTURE,
        {"project_id": PROJECT_ID, "confirmed": True, "name": "local"},
    )

    assert response["status"] == "failed"
    assert "не подключён" in response["error"]


def test_env_set_ciphertext_does_not_open_as_record():
    """
    Шифротекст набора привязан к своему домену и не расшифровывается как запись
    """
    cipher = SecretCipher("k1", {"k1": bytes(32)})
    record_id = uuid4()
    sealed = cipher.seal(record_id, "SECRET=1", ENV_SET_DOMAIN)

    assert cipher.open(record_id, sealed, ENV_SET_DOMAIN) == "SECRET=1"
    with pytest.raises(CipherError):
        cipher.open(record_id, sealed)


@pytest.mark.parametrize("target", [".env", "api/.env.local", "web/.ENV.Prod", ".env.dev-1"])
def test_requested_target_accepts_env_files(target):
    """
    Снимок и запись принимают .env и .env.<имя> в любом каталоге репозитория
    """
    assert str(env_sets.requested_target(target)) == target


@pytest.mark.parametrize(
    "target",
    ["README.md", ".env.", ".env.local/x", "api/.env.local.bak/", ".envrc", "env", ".env.a b"],
)
def test_requested_target_rejects_other_files(target):
    """
    Любой другой файл репозитория не читается в набор и не перезаписывается
    """
    with pytest.raises(env_sets.EnvSetError, match="target"):
        env_sets.requested_target(target)
