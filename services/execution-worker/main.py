from fastapi import FastAPI

from services.common.schemas.response import HealthResponse

app = FastAPI()


@app.get("/health")
async def health() -> HealthResponse:
    return HealthResponse(status="ok", service="execution-worker")
