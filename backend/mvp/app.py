from pathlib import Path
from threading import Lock
from time import monotonic
from typing import Annotated

import psycopg
from fastapi import Depends, FastAPI, HTTPException, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles
from starlette.concurrency import run_in_threadpool
from starlette.middleware.trustedhost import TrustedHostMiddleware

from . import accounts, auth, demo_admin, general_admin, notification_preferences, pncp, portfolio_notes, storage


class Assets(StaticFiles):
    async def get_response(self, path, scope):
        if Path(path).suffix not in {".css", ".js"}:
            raise HTTPException(404)
        return await super().get_response(path, scope)

FRONTEND = Path(__file__).resolve().parents[2] / "frontend" / "mvp"
app = FastAPI(title="NAAP Monitor", docs_url=None, redoc_url=None, openapi_url=None)
app.add_middleware(TrustedHostMiddleware, allowed_hosts=auth.allowed_hosts())
app.include_router(auth.router)
app.include_router(notification_preferences.router)
app.include_router(portfolio_notes.router)
if not auth.PUBLIC_ORIGIN:
    app.include_router(general_admin.router)
if auth.LOCAL_ADMIN_DEMO:
    app.include_router(demo_admin.router)
app.mount("/static", Assets(directory=FRONTEND), name="static")
fetch_lock = Lock()
documents_lock = Lock()
last_attempt = float("-inf")
last_documents_attempt = float("-inf")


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
def sign_in_page(request: Request):
    session = auth.active_session(request)
    if session:
        return RedirectResponse("/gestao" if session.general else "/perfil", status_code=303)
    return FileResponse(FRONTEND / "login.html")


@app.get("/minhas-carteiras", include_in_schema=False)
def own_portfolios_link():
    return RedirectResponse("/perfil#carteiras", status_code=303)


@app.get("/perfil", include_in_schema=False)
def profile(request: Request):
    if not auth.active_session(request):
        return RedirectResponse("/", status_code=303)
    return FileResponse(FRONTEND / "portfolio.html")


@app.get("/perfil/licitacoes", include_in_schema=False)
def dashboard(request: Request):
    if not auth.active_session(request):
        return RedirectResponse("/", status_code=303)
    return FileResponse(FRONTEND / "index.html")


@app.get("/perfil/equipe", include_in_schema=False)
def team_page(request: Request):
    session = auth.active_session(request)
    if not session:
        return RedirectResponse("/", status_code=303)
    if not session.team_lead:
        raise HTTPException(403, "Esta visão pertence à liderança do grupo.")
    return FileResponse(FRONTEND / "team.html")


@app.get("/administracao", include_in_schema=False)
def administration(request: Request):
    if not auth.LOCAL_ADMIN_DEMO:
        raise HTTPException(404)
    session = auth.active_session(request)
    if not session:
        return RedirectResponse("/", status_code=303)
    if not session.temporary:
        raise HTTPException(403)
    return FileResponse(FRONTEND / "admin.html")


@app.get("/gestao", include_in_schema=False)
def management(request: Request):
    if auth.PUBLIC_ORIGIN:
        raise HTTPException(404)
    session = auth.active_session(request)
    if not session:
        return RedirectResponse("/", status_code=303)
    if not session.general:
        raise HTTPException(403)
    return FileResponse(FRONTEND / "management.html")


@app.get("/api/saude")
def health():
    with storage.connect() as connection:
        connection.execute("SELECT 1 FROM naap_mvp.query_snapshot LIMIT 1")
    with accounts.connect_api() as connection:
        connection.execute("SELECT 1 FROM naap_auth.session LIMIT 1")
        available = connection.execute(
            "SELECT to_regprocedure('naap_auth.notification_preferences(text,jsonb)') IS NOT NULL "
            "AND to_regprocedure('naap_auth.portfolio_note(text,text,text,text,integer)') IS NOT NULL "
            "AND to_regprocedure('naap_auth.team_directory(text)') IS NOT NULL"
        ).fetchone()[0]
        if not available:
            raise HTTPException(503, "A migração do perfil ainda está pendente.")
    if not auth.PUBLIC_ORIGIN:
        with accounts.connect_general_admin() as connection:
            connection.execute("SELECT 1 FROM naap_auth.general_session LIMIT 1")
    return {"status": "ok"}


@app.get("/api/licitacoes", dependencies=[Depends(auth.require_session)])
def read_cache(search: Annotated[pncp.Search, Query()]):
    return {"result": storage.load(search)}


@app.get("/api/licitacoes/documentos")
async def list_documents(control: Annotated[str, Query(pattern=pncp.DOCUMENT_CONTROL_PATTERN)],
                         request: Request, session: Annotated[auth.Session, Depends(auth.require_session)]):
    global last_documents_attempt
    auth.require_browser_session(request, session, required=True)
    if not documents_lock.acquire(blocking=False):
        raise HTTPException(409, "Já existe uma consulta de documentos em andamento.")
    try:
        if monotonic() - last_documents_attempt < 1:
            raise HTTPException(429, "Aguarde um momento antes de consultar os documentos novamente.")
        last_documents_attempt = monotonic()
        return {"documents": await pncp.fetch_documents(control)}
    except pncp.PncpError as exc:
        raise HTTPException(exc.status, str(exc)) from exc
    finally:
        documents_lock.release()


@app.post("/api/licitacoes/atualizar", dependencies=[Depends(auth.require_session)])
async def refresh(search: pncp.Search, request: Request):
    global last_attempt
    auth.require_origin(request, required=True)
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
