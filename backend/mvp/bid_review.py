"""Pontos de atenção por licitação: ficha de conferência para o contador.

Junta o registro gravado pelo monitor (naap_auth.pncp_record), a consulta ao vivo do PNCP (contratação, itens e
arquivos) e as compras recentes do mesmo órgão. Cada ponto cita a regra e os dados usados; não substitui parecer.
As regras são funções puras (analyze) para ficarem fáceis de testar e de ajustar.
"""

import asyncio
import math
import re
import statistics
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation
from time import monotonic
from typing import Annotated

import psycopg
from fastapi import APIRouter, Depends, HTTPException, Path

from . import accounts, auth, permissions, pncp

router = APIRouter(prefix="/api")
BRT = timezone(timedelta(hours=-3), "BRT")
CACHE_SECONDS = 10 * 60
LIVE_SECONDS = 15  # teto da consulta ao vivo; sem resposta, a ficha sai só com os dados do monitor
_cache: dict[str, tuple[float, dict]] = {}
_pncp_slots = asyncio.Semaphore(2)

# Códigos de modalidade do PNCP.
LEILAO = {1, 13}
DIALOGO = 2
CONCURSO = 3
CONCORRENCIA = {4, 5}
PREGAO = {6, 7}
PRESENCIAL = {5, 7, 13}
DISPENSA = 8
LICITACAO = LEILAO | CONCORRENCIA | PREGAO | {CONCURSO, DIALOGO}
# Art. 75, I e II, atualizados pelo Decreto nº 12.807/2025 (mesmos valores da ferramenta Limites de dispensa).
DISPENSA_LIMITS = {2026: (Decimal("65492.11"), Decimal("130984.20"), "Decreto nº 12.807/2025"),
                   2025: (Decimal("62725.59"), Decimal("125451.15"), "Decreto nº 12.343/2024")}
HEALTH = re.compile(r"SA[UÚ]DE|HOSPITA|\bSUS\b|\bUBS\b|\bUPA\b", re.IGNORECASE)
MODALITY_CODES = {
    "leilão - eletrônico": 1, "diálogo competitivo": 2, "concurso": 3, "concorrência - eletrônica": 4,
    "concorrência - presencial": 5, "pregão - eletrônico": 6, "pregão - presencial": 7, "dispensa": 8,
    "inexigibilidade": 9, "manifestação de interesse": 10, "pré-qualificação": 11, "credenciamento": 12,
    "leilão - presencial": 13,
}


# ---------- Datas e valores ----------

def to_datetime(raw) -> datetime | None:
    if not raw:
        return None
    try:
        parsed = datetime.fromisoformat(str(raw))
    except ValueError:
        try:
            parsed = datetime.combine(date.fromisoformat(str(raw)[:10]), datetime.min.time())
        except ValueError:
            return None
    # Datas do PNCP vêm sem fuso (horário de Brasília).
    return (parsed if parsed.tzinfo else parsed.replace(tzinfo=BRT)).astimezone(BRT)


def to_decimal(raw) -> Decimal | None:
    try:
        value = Decimal(str(raw))
    except (TypeError, InvalidOperation):
        return None
    return value if value.is_finite() else None


def brl(value: Decimal | float | None) -> str:
    if value is None:
        return "—"
    text = f"{Decimal(value):,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")
    return f"R$ {text}"


def day(value: date) -> str:
    return value.strftime("%d/%m/%Y")


def easter(year: int) -> date:
    a, b, c = year % 19, year // 100, year % 100
    d, e = b // 4, b % 4
    f = (b + 8) // 25
    g = (b - f + 1) // 3
    h = (19 * a + b - d - g + 15) % 30
    i, k = c // 4, c % 4
    l = (32 + 2 * e + 2 * i - h - k) % 7
    m = (a + 11 * h + 22 * l) // 451
    month, rest = divmod(h + l - 7 * m + 114, 31)
    return date(year, month, rest + 1)


def national_holidays(year: int) -> set[date]:
    fixed = {(1, 1), (4, 21), (5, 1), (9, 7), (10, 12), (11, 2), (11, 15), (11, 20), (12, 25)}
    return {date(year, month, dd) for month, dd in fixed} | {easter(year) - timedelta(days=2)}


def business_days(start: date, end: date) -> int:
    """Dias úteis em (start, end]: exclui o dia da divulgação e inclui o do vencimento (art. 183)."""
    count, current = 0, start
    holidays = national_holidays(start.year) | national_holidays(end.year)
    while current < end:
        current += timedelta(days=1)
        if current.weekday() < 5 and current not in holidays:
            count += 1
    return count


# ---------- Regras ----------

def point(level: str, title: str, detail: str, rule: str = "", topic: str = "") -> dict:
    """level: alerta (provável descumprimento), atencao (conferir), ok (conferido) ou indisponivel."""
    return {"level": level, "title": title, "detail": detail, "rule": rule, "topic": topic}


def modality_code(facts: dict) -> int | None:
    if isinstance(facts.get("modality_id"), int):
        return facts["modality_id"]
    name = (facts.get("modality") or "").strip().lower()
    for key, code in MODALITY_CODES.items():
        if name.startswith(key):
            return code
    return None


def minimum_term(code: int | None, items: list[dict] | None) -> tuple[int, str, str] | None:
    """Prazo mínimo (dias úteis, dispositivo, base usada) para a modalidade e os itens conhecidos."""
    if code in LEILAO:
        return 15, "art. 55, III", "leilão"
    if code == CONCURSO:
        return 35, "art. 55, IV", "concurso (melhor técnica ou conteúdo artístico)"
    if code not in PREGAO | CONCORRENCIA:
        return None
    criteria = " ".join((item.get("criterioJulgamentoNome") or "") for item in items or []).lower()
    kinds = {(item.get("materialOuServico") or "").upper()[:1] for item in items or []} - {""}
    if re.search(r"t[eé]cnica|art[ií]stic", criteria):
        return 35, "art. 55, IV", "julgamento por técnica e preço, melhor técnica ou conteúdo artístico"
    if not kinds:
        return 8, "art. 55, I, a", "menor mínimo possível (itens não consultados)"
    other = bool(criteria) and not re.fullmatch(r"(\s*(menor pre[cç]o|maior desconto)\s*)+", criteria)
    if kinds == {"M"}:
        return (15, "art. 55, I, b", "aquisição de bens, outro critério") if other else \
               (8, "art. 55, I, a", "aquisição de bens, menor preço ou maior desconto")
    if other:
        return 35, "art. 55, II, d", "serviços ou obras, demais casos"
    return 10, "art. 55, II, a", "serviços comuns, menor preço ou maior desconto"


def term_points(facts: dict, items: list[dict] | None) -> list[dict]:
    code = modality_code(facts)
    published, deadline = to_datetime(facts.get("published")), to_datetime(facts.get("deadline"))
    if code not in LICITACAO | {DISPENSA}:
        return []
    if code == DIALOGO:
        return [point("indisponivel", "Prazo do diálogo competitivo não conferido",
                      "O diálogo competitivo tem fases e prazos próprios (art. 32). Confira no edital.", "art. 32", "prazo")]
    if not published or not deadline:
        return [point("indisponivel", "Prazo de propostas não conferido",
                      "O PNCP não informou a data de publicação ou de encerramento das propostas.", "art. 55", "prazo")]
    if deadline <= published:
        return [point("alerta", "Encerramento das propostas antes da publicação",
                      f"Publicada em {day(published.date())}, com propostas até {day(deadline.date())}. "
                      "Provável erro de cadastro no PNCP.", "art. 55", "prazo")]
    counted = business_days(published.date(), deadline.date())
    span = f"{counted} dia(s) útil(eis) entre a divulgação ({day(published.date())}) e o encerramento das propostas " \
           f"({day(deadline.date())})"
    holidays_note = " Feriados estaduais e municipais não foram descontados."
    if code == DISPENSA:
        if counted < 3:
            return [point("atencao", "Aviso de dispensa por menos de 3 dias úteis",
                          f"{span}. Nas dispensas por valor (art. 75, I e II), o aviso deve ficar disponível por no "
                          "mínimo 3 dias úteis (art. 75, §3º). Confira o amparo legal.", "art. 75, §3º", "prazo")]
        return [point("ok", "Aviso de dispensa com prazo de 3 dias úteis ou mais", span + ".", "art. 75, §3º", "prazo")]
    rule = minimum_term(code, items)
    if rule is None:
        return []
    minimum, article, basis = rule
    points = []
    health = bool(HEALTH.search(" ".join(filter(None, [facts.get("organization"), facts.get("unit")]))))
    if counted < minimum:
        half = math.ceil(minimum / 2)
        if health and counted >= half:
            points.append(point("atencao", "Prazo de propostas reduzido",
                                f"{span}. O mínimo é {minimum} dias úteis ({article}, {basis}). Órgãos do SUS podem "
                                f"reduzir até a metade ({half} dias) com decisão fundamentada (art. 55, §2º): confira se "
                                "ela consta do processo." + holidays_note, article, "prazo"))
        else:
            points.append(point("alerta", "Prazo de propostas abaixo do mínimo legal",
                                f"{span}. O mínimo é {minimum} dias úteis ({article}, {basis})." + holidays_note,
                                article, "prazo"))
    else:
        detail = f"{span}. Mínimo considerado: {minimum} dias úteis ({article}, {basis})."
        if code in CONCORRENCIA and minimum == 10 and counted < 25:
            points.append(point("atencao", "Confira se o objeto é serviço especial ou obra",
                                detail + " Para serviços especiais e obras o mínimo sobe para 25 dias úteis "
                                "(art. 55, II, b), 35 (semi-integrada) ou 60 (integrada).", "art. 55, II", "prazo"))
        else:
            points.append(point("ok", "Prazo de propostas atende ao mínimo", detail, article, "prazo"))

    changed = to_datetime(facts.get("changed"))
    if changed and changed.date() > published.date() + timedelta(days=1) and changed < deadline:
        after = business_days(changed.date(), deadline.date())
        if after < minimum:
            points.append(point("atencao", "Alteração depois da publicação",
                                f"A contratação foi atualizada no PNCP em {day(changed.date())}, a {after} dia(s) "
                                f"útil(eis) do encerramento. Se o edital mudou de forma que afete as propostas, o prazo "
                                "precisa ser reaberto (art. 55, §1º).", "art. 55, §1º", "prazo"))
    return points


DOC_EDITAL = re.compile(r"\bedital\b", re.IGNORECASE)
DOC_TR = re.compile(r"termo\s+de\s+refer|projeto\s+b[aá]sico|anteprojeto|projeto\s+executivo|\bT\.?R\.?\b",
                    re.IGNORECASE)
DOC_DIRECT = re.compile(r"aviso\s+de\s+contrata[cç][aã]o\s+direta|dispensa|inexigibilidade|ratifica", re.IGNORECASE)


def document_points(facts: dict, documents: list[dict] | None) -> list[dict]:
    code = modality_code(facts)
    if documents is None:
        return [point("indisponivel", "Arquivos do edital não conferidos",
                      "Não foi possível consultar a lista de arquivos no PNCP agora.", "art. 54", "documentos")]
    names = [" ".join(filter(None, [doc.get("kind"), doc.get("title")])) for doc in documents]
    if not documents:
        if code in LICITACAO:
            return [point("alerta", "Nenhum arquivo publicado no PNCP",
                          "O edital e os anexos devem ficar disponíveis na íntegra no PNCP (art. 54).", "art. 54",
                          "documentos")]
        return [point("atencao", "Nenhum arquivo publicado no PNCP",
                      "Não há arquivos desta contratação no PNCP. O ato que autoriza a contratação direta deve ser "
                      "divulgado (art. 72, parágrafo único).", "art. 72, parágrafo único", "documentos")]
    points = []
    if code in LICITACAO:
        if any(DOC_EDITAL.search(name) for name in names):
            points.append(point("ok", "Edital publicado", f"{len(documents)} arquivo(s) no PNCP.", "art. 54", "documentos"))
        else:
            points.append(point("alerta", "Edital não encontrado entre os arquivos",
                                f"{len(documents)} arquivo(s) no PNCP, nenhum identificado como edital.", "art. 54",
                                "documentos"))
    elif not any(DOC_DIRECT.search(name) or DOC_TR.search(name) for name in names):
        points.append(point("atencao", "Aviso ou ato da contratação direta não identificado",
                            f"{len(documents)} arquivo(s) no PNCP, nenhum identificado como aviso, ato de dispensa ou "
                            "inexigibilidade ou termo de referência.", "art. 72", "documentos"))
    if any(DOC_TR.search(name) for name in names):
        points.append(point("ok", "Termo de referência ou projeto publicado", "Arquivo próprio encontrado no PNCP.",
                            "art. 6º, XXIII e XXV", "documentos"))
    elif code in LICITACAO and any(DOC_EDITAL.search(name) for name in names):
        # É comum o termo de referência vir dentro do PDF do edital: só dá para conferir abrindo o arquivo.
        points.append(point("indisponivel", "Termo de referência sem arquivo próprio",
                            "Confira se ele está entre os anexos do edital: integra o edital (art. 54) e é obrigatório "
                            "na instrução (art. 18, II).", "art. 18, II; art. 54", "documentos"))
    else:
        points.append(point("atencao", "Termo de referência não publicado",
                            "Nenhum arquivo identificado como termo de referência ou projeto básico. Ele é obrigatório "
                            "na instrução (art. 18, II; art. 72, I) e deve ser divulgado com o edital ou o aviso.",
                            "art. 18, II; art. 72, I", "documentos"))
    return points


def value_points(facts: dict, peers: list[dict]) -> tuple[list[dict], dict]:
    value = to_decimal(facts.get("value"))
    secret = facts.get("secret_budget")
    summary = {"count": 0, "median": None, "p90": None, "max": None, "rank": None, "basis": None}
    if not value:
        if secret in (2, 3):
            return [point("ok", "Orçamento sigiloso",
                          "O órgão marcou o orçamento como sigiloso. É permitido quando justificado (art. 24).",
                          "art. 24", "valor")], summary
        return [point("atencao", "Valor estimado não informado",
                      "O PNCP não traz o valor estimado e o orçamento não está marcado como sigiloso.", "art. 24",
                      "valor")], summary
    code = modality_code(facts)
    known = [(to_decimal(peer.get("value")), peer) for peer in peers]
    known = [(amount, peer) for amount, peer in known if amount and amount > 0]
    same = [amount for amount, peer in known if modality_code({"modality": peer.get("modality")}) == code]
    basis, values = ("mesma modalidade", same) if len(same) >= 5 else ("todas as modalidades", [a for a, _ in known])
    points = []
    if len(values) < 5:
        points.append(point("indisponivel", "Histórico do órgão insuficiente",
                            f"O monitor guardou {len(known)} outra(s) compra(s) com valor deste órgão nos últimos 12 meses."
                            " São necessárias 5 para comparar.", "", "valor"))
    else:
        ordered = sorted(values)
        median = statistics.median(ordered)
        p90 = ordered[min(len(ordered) - 1, math.ceil(0.9 * len(ordered)) - 1)]
        rank = sum(1 for amount in ordered if amount < value) / len(ordered)
        summary.update(count=len(ordered), median=str(median), p90=str(p90), max=str(ordered[-1]), rank=rank, basis=basis)
        ratio = value / median if median else None
        context = (f"{brl(value)} contra mediana de {brl(median)} em {len(ordered)} compras do órgão nos últimos 12 meses "
                   f"({basis}).")
        if ratio is not None and ratio >= 10 and value > ordered[-1]:
            points.append(point("atencao", "Valor muito acima do padrão do órgão",
                                f"{context} É {ratio:.0f} vezes a mediana e o maior valor do período. Confira a pesquisa "
                                "de preços (art. 23) e se o objeto foi agrupado.", "art. 23", "valor"))
        elif rank >= 0.9:
            points.append(point("atencao", "Valor entre os 10% mais altos do órgão",
                                f"{context} Confira a pesquisa de preços (art. 23).", "art. 23", "valor"))
        else:
            points.append(point("ok", "Valor dentro do padrão do órgão",
                                f"{context} Maior que {rank:.0%} delas.", "art. 23", "valor"))

    if code == DISPENSA:
        published = to_datetime(facts.get("published"))
        year = (published or datetime.now(BRT)).year
        limits = DISPENSA_LIMITS.get(year)
        same_year = [amount for amount, peer in known
                     if modality_code({"modality": peer.get("modality")}) == DISPENSA
                     and (to_datetime(peer.get("published_at")) or datetime.min.replace(tzinfo=BRT)).year == year]
        total = value + sum(same_year)
        if limits and same_year and total > limits[0]:
            points.append(point("atencao", "Soma de dispensas do órgão acima do limite anual",
                                f"Com esta, o monitor viu {len(same_year) + 1} dispensas do órgão em {year}, somando "
                                f"{brl(total)}. O limite por objeto de mesma natureza é {brl(limits[0])} (bens e serviços) "
                                f"ou {brl(limits[1])} (obras e engenharia), {limits[2]}. Confira se não há fracionamento "
                                "(art. 75, §1º).", "art. 75, §1º", "valor"))
    return points, summary


def form_points(facts: dict) -> list[dict]:
    code = modality_code(facts)
    if code not in PRESENCIAL:
        return []
    if facts.get("detail_loaded") is not True:
        return [point("indisponivel", "Justificativa da forma presencial não conferida",
                      "Não foi possível consultar a contratação completa no PNCP agora.", "art. 17, §2º", "forma")]
    reason = (facts.get("presential_reason") or "").strip()
    if not reason:
        return [point("alerta", "Licitação presencial sem justificativa no PNCP",
                      "A forma eletrônica é a regra. A presencial exige motivação e gravação da sessão em áudio e vídeo "
                      "(art. 17, §§ 2º e 5º).", "art. 17, §2º", "forma")]
    excerpt = reason if len(reason) <= 280 else reason[:279].rstrip() + "…"
    return [point("ok", "Justificativa da forma presencial publicada", excerpt, "art. 17, §2º", "forma")]


ORDER = {"alerta": 0, "atencao": 1, "indisponivel": 2, "ok": 3}


def analyze(facts: dict, items: list[dict] | None, documents: list[dict] | None, peers: list[dict]) -> dict:
    points = term_points(facts, items) + document_points(facts, documents) + form_points(facts)
    values, summary = value_points(facts, peers)
    points += values
    points.sort(key=lambda item: ORDER[item["level"]])
    counts = {level: sum(1 for item in points if item["level"] == level) for level in ORDER}
    return {"points": points, "counts": counts, "peers": summary}


# ---------- Montagem da ficha ----------

def merge_facts(record: dict | None, detail: dict | None) -> dict:
    snap = (record or {}).get("snapshot") or {}
    detail = detail or {}
    unit = detail.get("unidadeOrgao") or {}
    org = detail.get("orgaoEntidade") or {}
    legal = detail.get("amparoLegal") or {}
    return {
        "control": detail.get("numeroControlePNCP") or (record or {}).get("control"),
        "title": detail.get("objetoCompra") or (record or {}).get("title") or snap.get("title"),
        "organization": org.get("razaoSocial") or snap.get("organization"),
        "cnpj": org.get("cnpj") or snap.get("cnpj"),
        "unit": unit.get("nomeUnidade") or snap.get("unit"),
        "city": unit.get("municipioNome") or snap.get("city"),
        "state": unit.get("ufSigla") or snap.get("state"),
        "modality_id": detail.get("modalidadeId"),
        "modality": detail.get("modalidadeNome") or snap.get("modality"),
        "dispute": detail.get("modoDisputaNome"),
        "status": detail.get("situacaoCompraNome") or (record or {}).get("status") or snap.get("status"),
        "srp": detail.get("srp"),
        "legal_basis": " · ".join(filter(None, [legal.get("nome"), legal.get("descricao")])) or None,
        "process": detail.get("processo"),
        "number": detail.get("numeroCompra"),
        "value": detail.get("valorTotalEstimado") if detail else snap.get("value"),
        "approved_value": detail.get("valorTotalHomologado"),
        "secret_budget": detail.get("orcamentoSigilosoCodigo"),
        "published": detail.get("dataPublicacaoPncp") or (record or {}).get("published_at") or snap.get("published"),
        "opening": detail.get("dataAberturaProposta"),
        "deadline": detail.get("dataEncerramentoProposta") or (record or {}).get("deadline_at") or snap.get("deadline"),
        "changed": detail.get("dataAtualizacao"),
        "presential_reason": detail.get("justificativaPresencial"),
        "complement": detail.get("informacaoComplementar"),
        "source_system": detail.get("linkSistemaOrigem") if str(detail.get("linkSistemaOrigem") or "").startswith("https://") else None,
        "first_seen_at": (record or {}).get("first_seen_at"),
        "detail_loaded": bool(detail),
    }


async def guarded(call, deadline: float):
    """Uma consulta ao PNCP; o prazo é comum às três, para a ficha nunca ficar presa no PNCP lento."""
    try:
        async with asyncio.timeout_at(deadline):
            async with _pncp_slots:
                return await call, None
    except TimeoutError:
        call.close()
        return None, "O PNCP não respondeu dentro do tempo limite."
    except pncp.PncpError as exc:
        return None, str(exc)


async def live(cnpj: str, year: int, sequence: int) -> dict:
    key = f"{cnpj}/{year}/{sequence}"
    cached = _cache.get(key)
    if cached and monotonic() - cached[0] < CACHE_SECONDS:
        return cached[1]
    control = f"{cnpj}-1-{sequence:06d}/{year}"
    deadline = asyncio.get_running_loop().time() + LIVE_SECONDS
    (detail, detail_error), (items, items_error), (documents, documents_error) = await asyncio.gather(
        guarded(pncp.fetch_purchase(cnpj, year, sequence), deadline),
        guarded(pncp.fetch_items(cnpj, year, sequence), deadline),
        guarded(pncp.fetch_documents(control), deadline))
    result = {"detail": detail, "items": items, "documents": documents,
              "errors": {"detail": detail_error, "items": items_error, "documents": documents_error}}
    if not any(result["errors"].values()):
        if len(_cache) > 300:
            _cache.clear()
        _cache[key] = (monotonic(), result)
    return result


def stored(session: auth.Session, cnpj: str, year: int, sequence: int) -> dict:
    connect, function = ((accounts.connect_general_admin, "general_admin_purchase_review") if session.general
                         else (accounts.connect_api, "member_purchase_review"))
    try:
        with connect() as db:
            return db.execute(f"SELECT naap_auth.{function}(%s, %s, %s, %s)",
                              (session.digest, cnpj, year, sequence)).fetchone()[0]
    except psycopg.errors.InsufficientPrivilege as exc:
        raise HTTPException(403, "Seu perfil não permite esta consulta.") from exc


CnpjPath = Annotated[str, Path(pattern=r"^[A-Z0-9]{12}[0-9]{2}$")]


@router.get("/licitacoes/ficha/{cnpj}/{year}/{sequence}")
async def review(cnpj: CnpjPath, year: Annotated[int, Path(ge=2000, le=2200)],
                 sequence: Annotated[int, Path(ge=1, le=9_999_999_999)],
                 session: Annotated[auth.Session, Depends(permissions.require_feature("consulta-pncp"))]):
    if session.temporary:
        raise HTTPException(403, "Seu perfil não permite esta consulta.")
    data = await asyncio.to_thread(stored, session, cnpj, year, sequence)
    fetched = await live(cnpj, year, sequence)
    record, detail = data["record"], fetched["detail"]
    if record is None and detail is None:
        if fetched["errors"]["detail"]:
            raise HTTPException(502, fetched["errors"]["detail"])
        raise HTTPException(404, "Contratação não encontrada no PNCP.")
    facts = merge_facts(record, detail)
    analysis = analyze(facts, fetched["items"], fetched["documents"], data["peers"])
    items = fetched["items"] or []
    return {
        "purchase": {**{key: value for key, value in facts.items() if key not in {"detail_loaded", "modality_id"}},
                     "portal_url": f"{pncp.PORTAL_URL}/editais/{cnpj}/{year}/{sequence}",
                     "items": len(items) if fetched["items"] is not None else None,
                     "materials": sum(1 for item in items if (item.get("materialOuServico") or "").upper().startswith("M")),
                     "services": sum(1 for item in items if (item.get("materialOuServico") or "").upper().startswith("S")),
                     "criteria": sorted({item["criterioJulgamentoNome"] for item in items if item.get("criterioJulgamentoNome")})},
        **analysis,
        "documents": fetched["documents"],
        "recent": data["peers"][:8],
        "clients": data["clients"],
        "sources": {"monitor": record is not None, **{key: value is None for key, value in fetched["errors"].items()}},
        "errors": {key: value for key, value in fetched["errors"].items() if value},
        "generated_at": datetime.now(timezone.utc).isoformat(),
    }
