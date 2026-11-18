from fastapi import FastAPI

from services.common.constant.response import HealthResponse

app = FastAPI()


@app.get("/health")
async def health() -> HealthResponse:
    return HealthResponse(status="ok", service="execution-worker")
