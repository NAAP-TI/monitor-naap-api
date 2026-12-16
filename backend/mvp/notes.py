"""Notas explicativas (/notas): ferramenta própria, separada da Análise de balanços.

Um documento por contador, cliente e exercício. As notas cuidam do contexto, dos critérios e das informações
qualitativas (ficha da entidade); os números vêm da análise de balanços do mesmo cliente e exercício, quando existe,
ou são digitados aqui. O motor (modelos, campos vinculados, renderização, conferência e .docx) fica em balance_notes.
Acesso pelas funções SECURITY DEFINER de infrastructure/auth/explanatory_notes.sql (migração 0028).
"""
import re
from datetime import date, datetime, timezone
from typing import Annotated, Literal
from uuid import UUID

import psycopg
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi.concurrency import run_in_threadpool
from psycopg.types.json import Jsonb
from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from . import accounts, auth, balance_notes as engine, balance_rules

router = APIRouter(prefix="/api/notas")
Session = Annotated[auth.Session, Depends(auth.require_session)]
ModelKey = Literal[tuple(engine.MODEL_BY_KEY)]  # type: ignore[valid-type]
ProfileKey = Literal[tuple(key for key, *_ in engine.PROFILE)]  # type: ignore[valid-type]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


class OpenIn(Strict):
    ibge: Annotated[str, StringConstraints(pattern=r"^[0-9]{7}$")]
    cnpj: Annotated[str, StringConstraints(pattern=r"^[A-Z0-9]{12}[0-9]{2}$")] | None = None
    year: int = Field(ge=2000, le=2100)


class NoteIn(Strict):
    title: Annotated[str, StringConstraints(max_length=200)]
    text: Annotated[str, StringConstraints(max_length=30000)]
    model: ModelKey | None = None


class NotesIn(Strict):
    notes: list[NoteIn] = Field(max_length=60)
    revision: int = Field(ge=0, le=2147483647)


class PreviewIn(Strict):
    notes: list[NoteIn] = Field(max_length=60)


class ModelsIn(Strict):
    models: list[ModelKey] = Field(min_length=1, max_length=len(engine.MODELS))
    mode: Literal["substituir", "acrescentar"] = "acrescentar"
    revision: int = Field(ge=0, le=2147483647)


class StartIn(Strict):
    origin: Literal["anterior", "ia"]
    revision: int = Field(ge=0, le=2147483647)


class ProfileIn(Strict):
    profile: dict[ProfileKey, Annotated[str, StringConstraints(max_length=4000)]]


class DataIn(Strict):
    values: dict[Literal[tuple(engine.DATA_KEYS)], float | None]  # type: ignore[valid-type]


class FillIn(Strict):
    overrides: dict[Annotated[str, StringConstraints(pattern=r"^c[0-9]{1,4}$")],
                    Annotated[str, StringConstraints(max_length=8000)]] = Field(max_length=300)


class AmountsIn(Strict):
    values: dict[str, dict[str, float | None]]
    previous: dict[str, dict[str, float | None]] | None = None


def member(session: auth.Session):
    if session.general or session.temporary:
        raise HTTPException(403, "As notas explicativas são feitas nas contas de contador e liderança.")


def writing(request: Request, session: auth.Session):
    auth.require_origin(request, required=True)
    auth.require_browser_session(request, session, required=True)
    member(session)


def call(sql: str, *params):
    try:
        with accounts.connect_api() as db:
            return db.execute(sql, params).fetchone()[0]
    except psycopg.errors.InsufficientPrivilege as exc:
        raise HTTPException(403, "Sua sessão encerrou ou seu perfil não permite esta operação.") from exc
    except psycopg.errors.LockNotAvailable as exc:
        raise HTTPException(403, "A administração desligou as notas explicativas temporariamente.") from exc
    except psycopg.errors.NoDataFound as exc:
        raise HTTPException(404, "Estas notas ou este cliente não estão disponíveis na sua carteira.") from exc
    except psycopg.errors.SerializationFailure as exc:
        raise HTTPException(409, "As notas foram alteradas em outra tela. Recarregue para ver a versão salva.") from exc
    except psycopg.errors.ProgramLimitExceeded as exc:
        raise HTTPException(429, "Limite de 200 documentos de notas por conta. Exclua os que não usa mais.") from exc


# Código IBGE: os dois primeiros dígitos são a UF.
UF = {"11": "RO", "12": "AC", "13": "AM", "14": "RR", "15": "PA", "16": "AP", "17": "TO", "21": "MA", "22": "PI",
      "23": "CE", "24": "RN", "25": "PB", "26": "PE", "27": "AL", "28": "SE", "29": "BA", "31": "MG", "32": "ES",
      "33": "RJ", "35": "SP", "41": "PR", "42": "SC", "43": "RS", "50": "MS", "51": "MT", "52": "GO", "53": "DF"}


def profile_defaults(doc: dict) -> dict:
    """O que o cadastro já sabe para a ficha (município, UF; nome oficial quando o cliente é a prefeitura)."""
    from .municipios import MUNICIPIOS  # noqa: PLC0415
    code = str(doc.get("municipality") or "")
    town = doc.get("municipality_name") or (MUNICIPIOS.get(code) or ("",))[0]
    uf = UF.get(code[:2], "")
    defaults = {"municipio": town, "uf": uf}
    if doc.get("entity"):  # entidade fora da carteira: o nome lido do relatório
        defaults["nome_oficial"] = doc["entity"]
    elif not doc.get("cnpj") and town:
        defaults["nome_oficial"] = f"Município de {town}" + (f" - {uf}" if uf else "")
    return {key: value for key, value in defaults.items() if value}


def context(doc: dict) -> engine.Context:
    profile = {**profile_defaults(doc), **(doc.get("profile") or {})}
    return engine.Context(year=doc["year"], client=doc["client"], cnpj=doc.get("cnpj"), values=doc.get("amounts"),
                          profile=profile, sources=doc.get("sources"))


def load(session: auth.Session, document: UUID) -> dict:
    return call("SELECT naap_auth.notes_get(%s, %s)", session.digest, document)


def sources(session: auth.Session, document: UUID) -> dict:
    return call("SELECT naap_auth.notes_sources(%s, %s)", session.digest, document)


def analysis_amounts(analysis: dict) -> dict:
    extraction = analysis.get("extraction") or {}
    values = balance_rules.clean_values(extraction.get("valores"))
    return {"valores": values, "anteriores": engine.previous_of(extraction)}


def import_analysis(session: auth.Session, document: UUID, analysis: dict):
    call("SELECT naap_auth.notes_amounts(%s, %s, %s, 'analise', %s)::text", session.digest, document,
         Jsonb(analysis_amounts(analysis)), analysis["id"])


def checks_summary(checks) -> dict:
    """Conferências da análise de balanços em números, com as que não fecham (para mostrar nas notas)."""
    checks = checks or []
    failed = [{"title": item.get("title"), "statements": item.get("statements")}
              for item in checks if item.get("status") == "divergente"]
    return {"total": len(checks), "ok": sum(item.get("status") == "ok" for item in checks),
            "attention": sum(item.get("status") == "atencao" for item in checks), "failed": failed}


def detail(session: auth.Session, document: UUID) -> dict:
    """Documento com o que a tela precisa: modelos sugeridos, campos, quadros, ficha e origens dos valores."""
    doc = load(session, document)
    ctx = context(doc)
    found = sources(session, document)
    analysis, previous, linked = found["analysis"], found["previous"], found.get("linked")
    return {**doc, "values": {"valores": ctx.values, "anteriores": ctx.previous},
            "support": {
                "catalog": {section: {"title": title, "fields": [{"key": key, "label": label} for key, label in fields]}
                            for section, (title, fields) in balance_rules.FIELDS.items()},
                "models": engine.model_catalog(ctx), "fields": ctx.catalog(), "tables": engine.table_catalog(),
                "profile_fields": [{"key": key, "label": label, "hint": hint, "long": long}
                                   for key, label, hint, long in engine.PROFILE],
                "profile_defaults": profile_defaults(doc),
                "data_fields": [{"key": key, "label": label} for key, label in engine.DATA],
                "analysis": analysis and {"id": analysis["id"], "updated_at": analysis["updated_at"],
                                          "ai_notes": len(analysis["notes"]) if analysis.get("model") != "regras" else 0},
                "linked": linked and {"id": linked["id"], "status": linked["status"], "pdfs": linked["pdfs"],
                                      "checks": checks_summary(linked.get("checks"))},
                "previous": previous and {"id": previous["id"], "year": previous["year"],
                                          "notes": len(previous["notes"] or []),
                                          "values": (previous.get("amounts") or {}).get("valores")},
            }}


@router.get("")
def list_documents(session: Session):
    member(session)
    return {"documents": call("SELECT naap_auth.notes_list(%s)", session.digest)}


@router.post("")
def open_document(payload: OpenIn, session: Session, request: Request):
    """Abre (ou cria) as notas do cliente e exercício. Na criação, puxa os valores da análise de balanços, se houver."""
    writing(request, session)
    if payload.year > date.today().year:
        raise HTTPException(422, "O exercício não pode ser futuro.")
    doc = call("SELECT naap_auth.notes_open(%s, %s, %s, %s)", session.digest, payload.ibge, payload.cnpj, payload.year)
    if doc["created"]:
        analysis = sources(session, doc["id"])["analysis"]
        if analysis:
            import_analysis(session, doc["id"], analysis)
    if not doc.get("has_bf"):
        found, name = bf_from_analysis(session, doc["id"])  # o BF já enviado na análise do mesmo cliente
        if found:
            return {**store_bf(session, doc["id"], found, name), "created": doc["created"]}
    return {**detail(session, doc["id"]), "created": doc["created"]}


@router.get("/{document}")
def read_document(document: UUID, session: Session):
    member(session)
    return detail(session, document)


@router.delete("/{document}", status_code=204)
def delete_document(document: UUID, session: Session, request: Request):
    writing(request, session)
    call("SELECT naap_auth.notes_delete(%s, %s)::text", session.digest, document)
    return Response(status_code=204)


@router.put("/{document}/notas")
def save_notes(document: UUID, payload: NotesIn, session: Session, request: Request):
    writing(request, session)
    notes = [clean_note(note.model_dump()) for note in payload.notes]
    return {"revision": call("SELECT naap_auth.notes_save(%s, %s, %s, %s)", session.digest, document, Jsonb(notes),
                             payload.revision)}


def clean_note(note: dict) -> dict:
    result = {"title": str(note.get("title", ""))[:200].replace("\x00", ""),
              "text": str(note.get("text", ""))[:30000].replace("\x00", "")}
    if note.get("model") in engine.MODEL_BY_KEY:
        result["model"] = note["model"]
    return result


def replace_notes(session: auth.Session, document: UUID, notes: list[dict], revision: int) -> dict:
    if len(notes) > 60:
        raise HTTPException(422, "Um documento pode ter até 60 notas. Remova algumas antes de inserir modelos.")
    call("SELECT naap_auth.notes_save(%s, %s, %s, %s)", session.digest, document,
         Jsonb([clean_note(note) for note in notes]), revision)
    return detail(session, document)


@router.post("/{document}/modelos")
def apply_models(document: UUID, payload: ModelsIn, session: Session, request: Request):
    """Inclui notas a partir dos modelos escolhidos. A versão anterior fica no histórico."""
    writing(request, session)
    created = engine.notes_from_models(list(dict.fromkeys(payload.models)))
    current = load(session, document)["notes"] if payload.mode == "acrescentar" else []
    return replace_notes(session, document, [*current, *created], payload.revision)


@router.post("/{document}/partir")
def start_from(document: UUID, payload: StartIn, session: Session, request: Request):
    """Parte das notas do exercício anterior ou do rascunho que a IA redigiu na análise de balanços."""
    writing(request, session)
    found = sources(session, document)
    if payload.origin == "anterior":
        notes = (found["previous"] or {}).get("notes") or []
        missing = "Não há notas do exercício anterior deste cliente."
    else:
        analysis = found["analysis"] or {}
        notes = (analysis.get("notes") or []) if analysis.get("model") != "regras" else []
        missing = "A análise de balanços deste cliente e exercício não tem rascunho de notas da IA."
    if not notes:
        raise HTTPException(404, missing)
    return replace_notes(session, document, [note for note in notes if isinstance(note, dict)], payload.revision)


@router.put("/{document}/ficha", status_code=204)
def save_profile(document: UUID, payload: ProfileIn, session: Session, request: Request):
    writing(request, session)
    call("SELECT naap_auth.notes_profile(%s, %s, %s)::text", session.digest, document,
         Jsonb(engine.clean_profile(payload.profile)))
    return Response(status_code=204)


@router.put("/{document}/valores")
def save_amounts(document: UUID, payload: AmountsIn, session: Session, request: Request):
    """Valores digitados nas notas (quando não há análise de balanços, ou para ajustar o que veio dela)."""
    writing(request, session)
    values, previous = engine.with_previous(balance_rules.clean_values(payload.values), payload.previous)
    call("SELECT naap_auth.notes_amounts(%s, %s, %s, 'manual', NULL)::text", session.digest, document,
         Jsonb({"valores": values, "anteriores": previous}))
    return detail(session, document)


@router.post("/{document}/valores/importar")
def import_amounts(document: UUID, session: Session, request: Request):
    """Atualiza os valores a partir da análise de balanços do mesmo cliente e exercício."""
    writing(request, session)
    analysis = sources(session, document)["analysis"]
    if not analysis:
        raise HTTPException(404, "Não há análise de balanços concluída deste cliente e exercício nas suas análises.")
    import_analysis(session, document, analysis)
    return detail(session, document)


@router.post("/{document}/previa")
def preview(document: UUID, payload: PreviewIn, session: Session):
    """Notas com os campos resolvidos e a conferência qualitativa (o que falta para publicar)."""
    member(session)
    ctx = context(load(session, document))
    notes = [note.model_dump() for note in payload.notes]
    rendered = engine.render(ctx, notes)
    return {"notes": rendered, "missing": sum(len(note["missing"]) for note in rendered),
            "text": engine.plain(rendered), "review": engine.review(ctx, notes, rendered)}


@router.get("/{document}/versoes")
def versions(document: UUID, session: Session):
    member(session)
    return call("SELECT naap_auth.notes_versions(%s, %s)", session.digest, document)


@router.get("/{document}/versoes/{version}")
def version(document: UUID, version: UUID, session: Session):
    member(session)
    return call("SELECT naap_auth.notes_version(%s, %s, %s)", session.digest, document, version)


@router.get("/{document}/notas.docx")
def download_docx(document: UUID, session: Session):
    member(session)
    doc = load(session, document)
    if not doc["notes"]:
        raise HTTPException(409, "Ainda não há notas para exportar.")
    content = engine.export_docx(doc["client"], doc["year"], engine.render(context(doc), doc["notes"]))
    name = f"notas-explicativas-{engine.slug(doc['client'])}-{doc['year']}.docx"
    return Response(content, media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                    headers={"Content-Disposition": f'attachment; filename="{name}"', "Cache-Control": "no-store"})


# ---------- Modelo do time: dados brutos (PDF do demonstrativo), dados informados e preenchimento ----------

MAX_PDF = 20 * 1024 * 1024
BF_PROFILE = {"gestor_nome": ("gestor", "nome"), "gestor_cargo": ("gestor", "cargo"),
              "contador_nome": ("contador", "nome"), "contador_crc": ("contador", "crc")}


def report_kind(name: str, content: bytes) -> str:
    """Tipo do relatório pelo conteúdo (o nome só separa os formatos do Word que têm a mesma assinatura)."""
    head = content[:1024].lstrip()
    suffix = "." + name.rsplit(".", 1)[-1].lower() if "." in name else ""
    if head.startswith(b"%PDF"):
        return ".pdf"
    if head.startswith(b"PK\x03\x04") and suffix in (".docx", ".odt"):
        return suffix
    if head.startswith(b"\xd0\xcf\x11\xe0") and suffix == ".doc":
        return ".doc"
    if head.startswith(b"{\\rtf") and suffix == ".rtf":
        return ".rtf"
    raise HTTPException(415, "Envie o relatório em PDF ou Word (.docx, .doc, .odt, .rtf), como sai do sistema contábil.")


def as_pdf(name: str, content: bytes) -> bytes:
    """Relatório em Word vira PDF (LibreOffice) e é lido do mesmo jeito."""
    kind = report_kind(name, content)
    if kind == ".pdf":
        return content
    from . import pdf_export  # noqa: PLC0415
    try:
        return next(iter(pdf_export.convert({f"relatorio{kind}": content}).values()))
    except pdf_export.Unavailable as exc:
        raise HTTPException(503, str(exc)) from exc


async def read_pdf(request: Request, name: str):
    """Corpo da requisição (PDF ou Word) lido como Balanço Financeiro, sem IA."""
    from . import bf_reader  # noqa: PLC0415 (pypdf só quando usado)
    body = bytearray()
    async for chunk in request.stream():
        body += chunk
        if len(body) > MAX_PDF:
            raise HTTPException(413, "O relatório pode ter até 20 MB.")
    content = await run_in_threadpool(as_pdf, name, bytes(body))
    try:
        return await run_in_threadpool(bf_reader.read, content)
    except bf_reader.NotBalance as exc:
        raise HTTPException(422, str(exc)) from exc


def store_bf(session: auth.Session, document: UUID, found: dict, file_name: str) -> dict:
    """Guarda o resultado da leitura (não o PDF) e leva gestor e contador das assinaturas para a ficha vazia."""
    doc = load(session, document)
    signatures = found["signatures"]
    for person in signatures.values():
        person.pop("documento", None)  # CPF do gestor e CRC por extenso não são necessários
    stored = {**found, "file_name": file_name.strip().replace("\x00", "")[:200],
              "read_at": datetime.now(timezone.utc).isoformat(timespec="seconds")}
    call("SELECT naap_auth.notes_source_set(%s, %s, 'bf', %s)::text", session.digest, document, Jsonb(stored))
    profile = dict(doc.get("profile") or {})
    added = {key: (signatures.get(who) or {}).get(part) for key, (who, part) in BF_PROFILE.items()
             if not profile.get(key) and (signatures.get(who) or {}).get(part)}
    if added:
        call("SELECT naap_auth.notes_profile(%s, %s, %s)::text", session.digest, document,
             Jsonb(engine.clean_profile({**profile, **added})))
    warnings = []
    year = found["header"].get("exercicio")
    if year and year != doc["year"]:
        warnings.append(f"O PDF é do exercício {year}, mas estas notas são de {doc['year']}.")
    failed = [item for item in found["checks"] if item["status"] == "divergente"]
    if failed:
        warnings.append(f"{len(failed)} soma(s) do demonstrativo não fecham. Confira com o sistema contábil.")
    return {**detail(session, document), "warnings": warnings, "profile_added": sorted(added)}


def bf_from_analysis(session: auth.Session, document: UUID) -> tuple[dict | None, str]:
    """Lê o Balanço Financeiro dos PDFs enviados na análise de balanços do mesmo cliente e exercício."""
    from . import bf_reader  # noqa: PLC0415
    try:
        with accounts.connect_api() as db:
            rows = db.execute("SELECT file_name, content FROM naap_auth.notes_analysis_files(%s, %s)",
                              (session.digest, document)).fetchall()
    except psycopg.Error:
        return None, ""  # sem acesso à análise ou documento de outra pessoa: as notas seguem sem o BF dela
    for name, content in rows:
        try:
            return bf_reader.read(bytes(content)), name
        except bf_reader.NotBalance:
            continue
    return None, ""


@router.post("/{document}/bf/analise")
def bf_from_linked_analysis(document: UUID, session: Session, request: Request):
    """Usa o BF enviado na análise de balanços, sem enviar o arquivo de novo."""
    writing(request, session)
    load(session, document)  # 404 para documento de outra pessoa
    found, name = bf_from_analysis(session, document)
    if not found:
        raise HTTPException(422, "A análise de balanços deste cliente não tem um Balanço Financeiro em PDF legível.")
    return store_bf(session, document, found, name)


@router.post("/{document}/bf")
async def upload_bf(document: UUID, request: Request, session: Session,
                    arquivo: Annotated[str, Query(min_length=1, max_length=200)]):
    """Troca o Balanço Financeiro em PDF de um documento já aberto."""
    writing(request, session)
    found = await read_pdf(request, arquivo)
    return await run_in_threadpool(store_bf, session, document, found, arquivo)


# ---------- Identificação do cliente pelo cabeçalho do relatório ----------

ENTITY_WORDS = ("CAMARA", "FUNDO", "INSTITUTO", "AUTARQUIA", "FUNDACAO", "SECRETARIA", "SERVICO", "EMPRESA",
                "CONSORCIO", "AGENCIA", "COMPANHIA", "HOSPITAL", "PREVIDENCIA")
STOP = {"DE", "DA", "DO", "DAS", "DOS", "E", "MUNICIPAL", "MUNICIPIO", "PREFEITURA"}


def plain(text: str) -> str:
    from . import bf_reader  # noqa: PLC0415
    return re.sub(r"[^A-Z0-9 ]", " ", bf_reader.norm(text or "")).strip()


def city_names(city: dict) -> set[str]:
    from .municipios import MUNICIPIOS  # noqa: PLC0415
    names = {plain(city["name"])}
    official = MUNICIPIOS.get(city["code"])
    if official:
        names.add(plain(official[0]))
    stripped = re.sub(r"^(PREFEITURA( MUNICIPAL)?|MUNICIPIO) (DE|DA|DO|DOS|DAS) ", "", plain(city["name"]))
    names.add(stripped)
    return {" ".join(name.split()) for name in names if name}


def entity_kind(header: dict) -> str | None:
    """Tipo de entidade no cabeçalho (Câmara, Fundo...); None = prefeitura ou município."""
    title = " " + " ".join(plain(header.get("entidade", "")).split()) + " "
    return next((word for word in ENTITY_WORDS if f" {word} " in title), None)


def outside(code: str, header: dict) -> dict:
    """Cliente fora da carteira: código IBGE e nome da entidade como vieram no relatório."""
    from . import bf_reader  # noqa: PLC0415
    from .municipios import MUNICIPIOS  # noqa: PLC0415
    town, uf = MUNICIPIOS[code]
    if entity_kind(header) is None:
        entity, name = "", f"Município de {town} - {uf}"
    else:
        entity = bf_reader.person_name(" ".join(header.get("entidade", "").split()))[:280]
        name = f"{entity if plain(town) in plain(entity) else f'{entity} ({town})'} - {uf}"
    return {"outside": True, "ibge": code, "cnpj": None, "entity": entity, "name": name,
            "key": f"fora:{code}"}


def identify(header: dict, cities: list[dict]) -> tuple[dict | None, str, list[dict]]:
    """(cliente, motivo, opções). cliente = {ibge, cnpj, name[, outside, entity]}; None quando não deu para saber
    com segurança, e aí opções traz os clientes fora da carteira possíveis para o contador escolher.

    Relatório de município ou entidade que não está na carteira também gera as notas: o documento fica
    identificado pelo código IBGE e pelo nome lido no cabeçalho (migração 0037).
    """
    from .municipios import MUNICIPIOS  # noqa: PLC0415
    title = " " + " ".join(plain(header.get("entidade", "")).split()) + " "
    if not title.strip():
        return None, "O relatório não traz o nome da entidade no cabeçalho.", []
    kind = entity_kind(header)
    found = []
    for city in cities:
        size = max((len(name) for name in city_names(city) if f" {name} " in title), default=0)
        if size:
            found.append((size, city))
    if not found:
        known = [(len(plain(name)), code) for code, (name, _uf) in MUNICIPIOS.items() if f" {plain(name)} " in title]
        best = max((size for size, _code in known), default=0)
        codes = sorted(code for size, code in known if size == best)
        if len(codes) == 1:
            return outside(codes[0], header), "", []
        if codes:
            return (None, "Há municípios com esse nome em mais de um estado. Escolha o município.",
                    [outside(code, header) for code in codes])
        return None, "Não identifiquei o município no cabeçalho do relatório. Escolha o cliente.", []
    best = max(size for size, _city in found)
    matches = [city for size, city in found if size == best]
    if len(matches) > 1:
        return None, "Mais de um município da sua carteira combina com o relatório. Escolha o cliente.", []
    city = matches[0]
    entities = city["entities"]
    extra = [outside(city["code"], header)] if city["code"] in MUNICIPIOS else []
    if kind is None:  # prefeitura ou município (consolidado)
        if city["municipal_scope"]:
            return {"ibge": city["code"], "cnpj": None, "name": city["name"]}, "", []
        own = [item for item in entities if re.search(r"PREFEITURA|MUNICIPIO", plain(item["name"]))]
        if len(own) == 1:
            return {"ibge": city["code"], "cnpj": own[0]["cnpj"], "name": own[0]["name"]}, "", []
        if not own and extra:
            return extra[0], "", []
        return None, f"{city['name']}: escolha a entidade do relatório.", extra
    words = set(title.split()) - STOP - {word for name in city_names(city) for word in name.split()}
    scored = sorted(((len(words & set(plain(item["name"]).split())), item) for item in entities
                     if kind in plain(item["name"]).split()), key=lambda pair: -pair[0])
    if scored and scored[0][0] > 0 and (len(scored) == 1 or scored[0][0] > scored[1][0]):
        item = scored[0][1]
        return {"ibge": city["code"], "cnpj": item["cnpj"], "name": item["name"]}, "", []
    if extra and (not scored or scored[0][0] == 0):  # entidade não cadastrada no município: fora da carteira
        return extra[0], "", []
    return None, f"{city['name']}: mais de uma entidade combina com “{header.get('entidade')}”. Escolha o cliente.", extra


@router.post("/ler")
async def read_report(request: Request, session: Session,
                      arquivo: Annotated[str, Query(min_length=1, max_length=200)],
                      cliente: Annotated[str | None, Query(pattern=r"^([0-9]{7}(\|[A-Z0-9]{12}[0-9]{2})?|fora:[0-9]{7})$")] = None,
                      ano: Annotated[int | None, Query(ge=2000, le=2100)] = None):
    """Fluxo direto: lê o relatório (PDF ou Word), identifica cliente e exercício e abre (ou cria) as notas dele.

    Sem identificação segura, devolve identified = false com o que foi lido, e a tela pede o cliente.
    """
    writing(request, session)
    found = await read_pdf(request, arquivo)
    cities = (await run_in_threadpool(auth.portfolios, request))["municipalities"]
    header = found["header"]
    year = ano or header.get("exercicio")
    options: list[dict] = []
    if cliente and cliente.startswith("fora:"):
        from .municipios import MUNICIPIOS  # noqa: PLC0415
        if cliente[5:] not in MUNICIPIOS:
            raise HTTPException(404, "Município não encontrado.")
        client, reason = outside(cliente[5:], header), ""
    elif cliente:
        ibge, _, cnpj = cliente.partition("|")
        city = next((item for item in cities if item["code"] == ibge), None)
        valid = city and ((not cnpj and city["municipal_scope"]) or any(item["cnpj"] == cnpj for item in city["entities"]))
        if not valid:
            raise HTTPException(404, "Este cliente não está na sua carteira.")
        client, reason = {"ibge": ibge, "cnpj": cnpj or None}, ""
    else:
        client, reason, options = identify(header, cities)
    if not year:
        reason = reason or "O relatório não informa o exercício. Escolha o ano."
    if not client or not year:
        return {"identified": False, "reason": reason, "header": header, "year": year,
                "options": options or ([client] if client else [])}
    if year > date.today().year:
        raise HTTPException(422, "O exercício do relatório não pode ser futuro.")
    if client.get("outside"):
        doc = await run_in_threadpool(call, "SELECT naap_auth.notes_open_outside(%s, %s, %s, %s, %s)",
                                      session.digest, client["ibge"], client["entity"], client["name"], year)
    else:
        doc = await run_in_threadpool(call, "SELECT naap_auth.notes_open(%s, %s, %s, %s)", session.digest,
                                      client["ibge"], client["cnpj"], year)
    if doc["created"]:
        analysis = (await run_in_threadpool(sources, session, doc["id"]))["analysis"]
        if analysis:
            await run_in_threadpool(import_analysis, session, doc["id"], analysis)
    result = await run_in_threadpool(store_bf, session, doc["id"], found, arquivo)
    return {**result, "identified": True, "created": doc["created"]}


@router.delete("/{document}/bf", status_code=204)
def remove_bf(document: UUID, session: Session, request: Request):
    writing(request, session)
    call("SELECT naap_auth.notes_source_set(%s, %s, 'bf', NULL)::text", session.digest, document)
    return Response(status_code=204)


@router.put("/{document}/dados")
def save_data(document: UUID, payload: DataIn, session: Session, request: Request):
    """Dados que não estão no demonstrativo (deduções do FUNDEB, saldos sem uso de caixa). Vazio = sem valor."""
    writing(request, session)
    values = engine.clean_data({key: value for key, value in payload.values.items() if value is not None})
    call("SELECT naap_auth.notes_source_set(%s, %s, 'dados', %s)::text", session.digest, document,
         Jsonb(values) if values else None)
    return detail(session, document)


def fill_view(session: auth.Session, document: UUID, template: UUID) -> tuple[dict, dict, list[dict]]:
    from . import note_templates  # noqa: PLC0415 (note_templates importa este módulo)
    doc = load(session, document)
    item = note_templates.load(session, template)
    overrides = (doc.get("fills") or {}).get(str(template)) or {}
    return doc, item, note_templates.filled_fields(context(doc), item, overrides)


def fill_summary(item: dict, fields: list[dict]) -> dict:
    from . import note_templates  # noqa: PLC0415
    count = {status: sum(1 for field in fields if field["status"] == status) for status in ("ok", "completar", "conferir")}
    return {"template": {key: item[key] for key in ("id", "name", "statement", "file_name", "updated_at")},
            "fields": fields, "count": count, "needs": note_templates.needs(fields)}


@router.get("/{document}/preencher/{template}")
def read_fill(document: UUID, template: UUID, session: Session):
    """Campos do modelo do time com o texto final para este cliente e exercício."""
    member(session)
    _doc, item, fields = fill_view(session, document, template)
    return fill_summary(item, fields)


@router.put("/{document}/preencher/{template}")
def save_fill(document: UUID, template: UUID, payload: FillIn, session: Session, request: Request):
    """Ajustes do contador nos campos deste documento (texto livre, aceita campos vinculados)."""
    writing(request, session)
    overrides = {key: value.replace("\x00", "") for key, value in payload.overrides.items()}
    call("SELECT naap_auth.notes_fill_save(%s, %s, %s, %s)::text", session.digest, document, template,
         Jsonb(overrides))
    _doc, item, fields = fill_view(session, document, template)
    return fill_summary(item, fields)


def to_pdf(files: dict[str, bytes]) -> dict[str, bytes]:
    from . import pdf_export  # noqa: PLC0415
    try:
        return pdf_export.convert(files)
    except pdf_export.Unavailable as exc:
        raise HTTPException(503, str(exc)) from exc


@router.get("/{document}/preencher/{template}/pdf")
def download_fill_pdf(document: UUID, template: UUID, session: Session):
    """O mesmo Word preenchido, convertido em PDF (o que falta sai grifado também no PDF)."""
    from . import note_templates  # noqa: PLC0415
    member(session)
    doc, item, fields = fill_view(session, document, template)
    name = f"NE-{item['statement'].upper()}-{engine.slug(doc['client'])}-{doc['year']}"
    pdf = to_pdf({f"{name}.docx": note_templates.filled_docx(note_templates.content_of(session, template), fields)})
    return Response(pdf[f"{name}.pdf"], media_type="application/pdf",
                    headers={"Content-Disposition": f'attachment; filename="{name}.pdf"', "Cache-Control": "no-store"})


@router.get("/{document}/preencher/{template}/docx")
def download_fill(document: UUID, template: UUID, session: Session):
    """O Word do time preenchido. O que falta ou não foi conferido continua grifado."""
    from . import note_templates  # noqa: PLC0415
    member(session)
    doc, item, fields = fill_view(session, document, template)
    content = note_templates.filled_docx(note_templates.content_of(session, template), fields)
    name = f"NE-{item['statement'].upper()}-{engine.slug(doc['client'])}-{doc['year']}.docx"
    return Response(content, media_type=note_templates.DOCX,
                    headers={"Content-Disposition": f'attachment; filename="{name}"', "Cache-Control": "no-store"})


class BatchIn(Strict):
    template: UUID
    documents: list[UUID] = Field(min_length=1, max_length=60)
    format: Literal["docx", "pdf"] = "docx"


@router.post("/lote")
def download_batch(payload: BatchIn, session: Session, request: Request):
    """Vários clientes de uma vez: um .zip com o Word de cada um no mesmo modelo e a lista do que ficou faltando."""
    import io  # noqa: PLC0415
    import zipfile  # noqa: PLC0415
    from . import note_templates  # noqa: PLC0415
    writing(request, session)
    content = note_templates.content_of(session, payload.template)
    out, pending, names, files = io.BytesIO(), [], set(), {}
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as archive:
        for document in dict.fromkeys(payload.documents):
            doc, item, fields = fill_view(session, document, payload.template)
            name = f"NE-{item['statement'].upper()}-{engine.slug(doc['client'])}-{doc['year']}"
            while f"{name}.docx" in names:
                name += "-2"
            names.add(f"{name}.docx")
            files[f"{name}.docx"] = note_templates.filled_docx(content, fields)
            missing = list(dict.fromkeys("Deduções do FUNDEB" if need["key"].startswith("fundeb_") else need["label"]
                                         for need in note_templates.needs(fields)))
            if missing:
                pending.append(f"{doc['client']} ({doc['year']}): " + "; ".join(missing))
        if payload.format == "pdf":
            files = to_pdf(files)
        for name, data in files.items():
            archive.writestr(name, data)
        if pending:
            archive.writestr("PENDENCIAS.txt", "Campos que ficaram grifados (a completar):\r\n\r\n" + "\r\n".join(pending) + "\r\n")
    stamp = datetime.now().strftime("%Y%m%d-%H%M")
    return Response(out.getvalue(), media_type="application/zip",
                    headers={"Content-Disposition": f'attachment; filename="notas-explicativas-lote-{stamp}.zip"',
                             "Cache-Control": "no-store"})
