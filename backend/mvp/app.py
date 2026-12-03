from pathlib import Path
from threading import Lock
from time import monotonic
from typing import Annotated

import psycopg
from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from starlette.concurrency import run_in_threadpool
from starlette.middleware.trustedhost import TrustedHostMiddleware

from . import accounts, auth, demo_admin, pncp, storage

FRONTEND = Path(__file__).resolve().parents[2] / "frontend" / "mvp"
app = FastAPI(title="NAAP Monitor", docs_url=None, redoc_url=None, openapi_url=None)
app.add_middleware(TrustedHostMiddleware, allowed_hosts=auth.allowed_hosts())
app.include_router(auth.router)
if auth.LOCAL_ADMIN_DEMO:
    app.include_router(demo_admin.router)
app.mount("/static", StaticFiles(directory=FRONTEND), name="static")
fetch_lock = Lock()
last_attempt = float("-inf")


@app.middleware("http")
async def security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers["Cache-Control"] = "no-store"
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Referrer-Policy"] = "no-referrer"
    response.headers["Content-Security-Policy"] = (
        "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
    )
    return response


@app.exception_handler(psycopg.Error)
async def database_error(_request: Request, _exception: psycopg.Error):
    return JSONResponse({"detail": "O banco local não está disponível."}, status_code=503)


@app.exception_handler(RequestValidationError)
async def invalid_request(_request: Request, exception: RequestValidationError):
    # Pydantic errors can contain the submitted password as input.
    detail = [{key: error[key] for key in ("loc", "msg", "type")} for error in exception.errors()]
    return JSONResponse({"detail": detail}, status_code=422)


@app.get("/", include_in_schema=False)
def dashboard():
    return FileResponse(FRONTEND / "index.html")


@app.get("/minhas-carteiras", include_in_schema=False)
def own_portfolios():
    return FileResponse(FRONTEND / "portfolio.html")


@app.get("/administracao", include_in_schema=False)
def administration():
    if not auth.LOCAL_ADMIN_DEMO:
        raise HTTPException(404)
    return FileResponse(FRONTEND / "admin.html")


@app.get("/api/saude")
def health():
    with storage.connect() as connection:
        connection.execute("SELECT 1 FROM naap_mvp.query_snapshot LIMIT 1")
    with accounts.connect_api() as connection:
        connection.execute("SELECT 1 FROM naap_auth.session LIMIT 1")
    return {"status": "ok"}


@app.get("/api/licitacoes")
def read_cache(search: Annotated[pncp.Search, Query()]):
    return {"result": storage.load(search)}


@app.post("/api/licitacoes/atualizar")
async def refresh(search: pncp.Search, request: Request):
    global last_attempt
    auth.require_origin(request)
    if not fetch_lock.acquire(blocking=False):
        raise HTTPException(409, "Já existe uma consulta ao PNCP em andamento.")
    try:
        if monotonic() - last_attempt < 3:
            raise HTTPException(429, "Aguarde alguns segundos antes de consultar novamente.")
        last_attempt = monotonic()
        try:
            result = await pncp.fetch_page(search)
        except pncp.PncpError as exc:
            raise HTTPException(exc.status, str(exc)) from exc
        return {"result": await run_in_threadpool(storage.save, search, result)}
    finally:
        fetch_lock.release()
