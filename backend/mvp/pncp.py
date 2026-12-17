import asyncio
import json
import re
from datetime import date
from decimal import Decimal
from typing import Annotated

import httpx
from pydantic import BaseModel, Field, TypeAdapter, ValidationError, model_validator

PUBLICATION_URL = "https://pncp.gov.br/api/consulta/v1/contratacoes/publicacao"
DETAIL_URL = "https://pncp.gov.br/api/consulta/v1/orgaos"
DOCUMENTS_API = "https://pncp.gov.br/api/pncp/v1/orgaos"
DOCUMENTS_SOURCE = DOCUMENTS_API
# Monitor das carteiras (backend/mvp/notifier.py): todas as modalidades, 50 registros por página.
UPDATES_URL = "https://pncp.gov.br/api/consulta/v1/contratacoes/atualizacao"
OPEN_PROPOSALS_URL = "https://pncp.gov.br/api/consulta/v1/contratacoes/proposta"
CONTRACTS_URL = "https://pncp.gov.br/api/consulta/v1/contratos"
PORTAL_URL = "https://pncp.gov.br/app"
ALL_MODALITIES = tuple(range(1, 14))
DOCUMENT_CONTROL_PATTERN = r"^([A-Z0-9]{12}[0-9]{2})-1-([0-9]{1,10})/(20[0-9]{2}|21[0-9]{2}|2200)$"
STATES = frozenset("AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO".split())
MODALITIES = {6, 7, 8, 9}


class Search(BaseModel):
    start: date
    end: date
    modality: Annotated[int, Field(ge=1)]
    uf: str = ""
    cnpj: Annotated[str, Field(pattern=r"^(?:[A-Z0-9]{12}[0-9]{2})?$")] = ""
    page: Annotated[int, Field(ge=1, le=5000)] = 1

    @model_validator(mode="after")
    def check_scope(self):
        if not 0 <= (self.end - self.start).days <= 30:
            raise ValueError("Informe um intervalo de até 31 dias com data inicial anterior ou igual à final.")
        if self.uf and self.uf not in STATES:
            raise ValueError("Selecione uma UF válida.")
        if self.modality not in MODALITIES:
            raise ValueError("Selecione uma modalidade disponível.")
        return self

    def pncp_params(self) -> dict:
        params = {
            "dataInicial": self.start.strftime("%Y%m%d"),
            "dataFinal": self.end.strftime("%Y%m%d"),
            "codigoModalidadeContratacao": self.modality,
            "pagina": self.page,
            "tamanhoPagina": 10,
        }
        if self.uf:
            params["uf"] = self.uf
        if self.cnpj:
            params["cnpj"] = self.cnpj
        return params


class Unit(BaseModel):
    codigoIbge: str | None = None
    ufSigla: str | None = None
    municipioNome: str | None = None
    nomeUnidade: str | None = None


class Organization(BaseModel):
    cnpj: str = Field(pattern=r"^[A-Z0-9]{12}[0-9]{2}$")
    razaoSocial: str | None = None
    esferaId: str | None = Field(default=None, max_length=2)  # M municipal, E estadual, F federal, D distrital


class Procurement(BaseModel):
    numeroControlePNCP: str = Field(min_length=1, max_length=120)
    objetoCompra: str = Field(min_length=1, max_length=24000)
    anoCompra: int = Field(ge=2000, le=2200)
    sequencialCompra: int = Field(ge=1)
    orgaoEntidade: Organization
    unidadeOrgao: Unit
    dataPublicacaoPncp: str | None = None
    dataAtualizacaoGlobal: str | None = None
    dataEncerramentoProposta: str | None = None
    modalidadeNome: str | None = None
    situacaoCompraNome: str | None = None
    valorTotalEstimado: Decimal | None = Field(default=None, allow_inf_nan=False)

    def project(self) -> dict:
        return {
            "id": self.numeroControlePNCP,
            "title": self.objetoCompra,
            "organization": self.orgaoEntidade.razaoSocial,
            "sphere": self.orgaoEntidade.esferaId,
            "cnpj": self.orgaoEntidade.cnpj,
            "city": self.unidadeOrgao.municipioNome,
            "state": self.unidadeOrgao.ufSigla,
            "unit": self.unidadeOrgao.nomeUnidade,
            "published": self.dataPublicacaoPncp,
            "updated": self.dataAtualizacaoGlobal,
            "deadline": self.dataEncerramentoProposta,
            "modality": self.modalidadeNome,
            "status": self.situacaoCompraNome,
            "value": str(self.valorTotalEstimado) if self.valorTotalEstimado is not None else None,
            "source_url": (
                f"{DETAIL_URL}/{self.orgaoEntidade.cnpj}/compras/{self.anoCompra}/{self.sequencialCompra}"
            ),
            "ibge": self.unidadeOrgao.codigoIbge,
            "portal_url": f"{PORTAL_URL}/editais/{self.orgaoEntidade.cnpj}/{self.anoCompra}/{self.sequencialCompra}",
        }


class Page(BaseModel):
    data: list[Procurement] = Field(max_length=10)
    totalRegistros: int = Field(ge=0)
    totalPaginas: int = Field(ge=0)
    numeroPagina: int = Field(ge=1)


class MonitorPage(BaseModel):
    data: list[Procurement] | None = Field(default=None, max_length=50)
    totalPaginas: int = Field(ge=0)
    numeroPagina: int = Field(ge=1)


class ContractKind(BaseModel):
    nome: str | None = None


class Contract(BaseModel):
    numeroControlePNCP: str = Field(min_length=1, max_length=120)
    anoContrato: int = Field(ge=2000, le=2200)
    sequencialContrato: int = Field(ge=1)
    orgaoEntidade: Organization
    unidadeOrgao: Unit | None = None
    objetoContrato: str | None = Field(default=None, max_length=24000)
    nomeRazaoSocialFornecedor: str | None = None
    tipoContrato: ContractKind | None = None
    valorGlobal: Decimal | None = Field(default=None, allow_inf_nan=False)
    dataPublicacaoPncp: str | None = None
    dataAtualizacao: str | None = None
    dataVigenciaInicio: str | None = None
    dataVigenciaFim: str | None = None

    def project(self) -> dict:
        unit = self.unidadeOrgao or Unit()
        return {
            "id": self.numeroControlePNCP,
            "title": self.objetoContrato or "Contrato sem objeto informado",
            "organization": self.orgaoEntidade.razaoSocial,
            "sphere": self.orgaoEntidade.esferaId,
            "cnpj": self.orgaoEntidade.cnpj,
            "ibge": unit.codigoIbge,
            "city": unit.municipioNome,
            "state": unit.ufSigla,
            "supplier": self.nomeRazaoSocialFornecedor,
            "kind": self.tipoContrato.nome if self.tipoContrato else None,
            "value": str(self.valorGlobal) if self.valorGlobal is not None else None,
            "published": self.dataPublicacaoPncp,
            "updated": self.dataAtualizacao,
            "starts": self.dataVigenciaInicio,
            "ends": self.dataVigenciaFim,
            "portal_url": f"{PORTAL_URL}/contratos/{self.orgaoEntidade.cnpj}/{self.anoContrato}/{self.sequencialContrato}",
        }


class ContractPage(BaseModel):
    data: list[Contract] | None = Field(default=None, max_length=500)
    totalPaginas: int = Field(ge=0)
    numeroPagina: int = Field(ge=1)


class Document(BaseModel):
    sequencialDocumento: int = Field(ge=1)
    titulo: str | None = Field(default=None, max_length=512)
    tipoDocumentoNome: str | None = Field(default=None, max_length=512)
    dataPublicacaoPncp: str | None = Field(default=None, max_length=64)


document_list = TypeAdapter(Annotated[list[Document], Field(max_length=200)])


class PncpError(Exception):
    def __init__(self, message: str, status: int = 502):
        super().__init__(message)
        self.status = status


async def fetch_json(url, *, params=None, limit=2 * 1024 * 1024, deadline=55):
    try:
        async with (
            asyncio.timeout(deadline),
            httpx.AsyncClient(
                timeout=httpx.Timeout(min(48, deadline), connect=8),
                follow_redirects=False,
                headers={"Accept": "application/json", "User-Agent": "NAAP-Monitor/0.1"},
            ) as client,
        ):
            async with client.stream("GET", url, params=params) as response:
                if response.status_code == 204:
                    return 204, None
                if response.status_code != 200:
                    raise PncpError(f"O PNCP respondeu com HTTP {response.status_code}.")
                if "application/json" not in response.headers.get("content-type", ""):
                    raise PncpError("O PNCP respondeu em um formato inesperado.")
                content = bytearray()
                async for chunk in response.aiter_bytes(16384):
                    content.extend(chunk)
                    if len(content) > limit:
                        raise PncpError("A resposta do PNCP excedeu o limite desta consulta.")
        return 200, json.loads(content, parse_float=Decimal)
    except (TimeoutError, httpx.TimeoutException) as exc:
        raise PncpError("O PNCP não respondeu dentro do tempo limite.", 504) from exc
    except httpx.HTTPError as exc:
        raise PncpError("A conexão com o PNCP falhou.") from exc
    except (ValueError, RecursionError) as exc:
        raise PncpError("O PNCP retornou dados fora do formato esperado.") from exc


async def fetch_page(search: Search) -> dict:
    status, data = await fetch_json(PUBLICATION_URL, params=search.pncp_params())
    if status == 204:
        return {"items": [], "total": None if search.page > 1 else 0,
                "pages": None if search.page > 1 else 0, "page": search.page}
    try:
        result = Page.model_validate(data)
    except ValidationError as exc:
        raise PncpError("O PNCP retornou dados fora do formato esperado.") from exc
    if result.numeroPagina != search.page:
        raise PncpError("O PNCP retornou uma página diferente da solicitada.")
    items = {}
    for item in result.data:
        if search.cnpj and item.orgaoEntidade.cnpj != search.cnpj:
            raise PncpError("O PNCP retornou um órgão fora do filtro solicitado.")
        if search.uf and item.unidadeOrgao.ufSigla != search.uf:
            raise PncpError("O PNCP retornou um registro fora da UF solicitada.")
        items.setdefault(item.numeroControlePNCP, item.project())
    return {"items": list(items.values()), "total": result.totalRegistros,
            "pages": result.totalPaginas, "page": result.numeroPagina}


async def fetch_documents(control: str) -> list[dict]:
    reference = re.fullmatch(DOCUMENT_CONTROL_PATTERN, control)
    if not reference or int(reference[2]) == 0:
        raise PncpError("Informe um identificador válido de contratação do PNCP.", 422)
    cnpj, number, year = reference.groups()
    resource = f"{cnpj}/compras/{year}/{int(number)}/arquivos"
    status, data = await fetch_json(f"{DOCUMENTS_API}/{resource}", limit=256 * 1024, deadline=35)
    if status == 204:
        return []
    try:
        documents = document_list.validate_python(data)
    except ValidationError as exc:
        raise PncpError("O PNCP retornou uma lista de documentos em formato inesperado.") from exc
    distinct = {item.sequencialDocumento: item for item in documents}
    return [{"number": number, "title": item.titulo, "kind": item.tipoDocumentoNome,
             "published": item.dataPublicacaoPncp, "source_url": f"{DOCUMENTS_SOURCE}/{resource}/{number}"}
            for number, item in sorted(distinct.items())]


async def fetch_monitor_page(url: str, params: dict, contracts: bool = False) -> tuple[list[dict], int]:
    """Uma página das consultas do monitor. Devolve (registros projetados, total de páginas)."""
    status, data = await fetch_json(url, params=params, limit=6 * 1024 * 1024)
    if status == 204:
        return [], 0
    try:
        page = (ContractPage if contracts else MonitorPage).model_validate(data)
    except ValidationError as exc:
        raise PncpError("O PNCP retornou dados fora do formato esperado.") from exc
    if page.numeroPagina != params.get("pagina", 1):
        raise PncpError("O PNCP retornou uma página diferente da solicitada.")
    return [item.project() for item in page.data or []], page.totalPaginas


# ---------- Ficha de pontos de atenção (backend/mvp/bid_review.py) ----------

class LegalBasis(BaseModel):
    nome: str | None = Field(default=None, max_length=512)
    descricao: str | None = Field(default=None, max_length=2048)


class PurchaseDetail(BaseModel):
    """Contratação completa (API do PNCP). Campos ausentes ficam None: a ficha avisa o que não pôde conferir."""
    numeroControlePNCP: str = Field(min_length=1, max_length=120)
    objetoCompra: str | None = Field(default=None, max_length=24000)
    informacaoComplementar: str | None = Field(default=None, max_length=24000)
    processo: str | None = Field(default=None, max_length=200)
    numeroCompra: str | None = Field(default=None, max_length=200)
    modalidadeId: int | None = None
    modalidadeNome: str | None = None
    modoDisputaNome: str | None = None
    situacaoCompraNome: str | None = None
    tipoInstrumentoConvocatorioNome: str | None = None
    srp: bool | None = None
    amparoLegal: LegalBasis | None = None
    orcamentoSigilosoCodigo: int | None = None
    orcamentoSigilosoDescricao: str | None = None
    valorTotalEstimado: Decimal | None = Field(default=None, allow_inf_nan=False)
    valorTotalHomologado: Decimal | None = Field(default=None, allow_inf_nan=False)
    dataPublicacaoPncp: str | None = None
    dataAberturaProposta: str | None = None
    dataEncerramentoProposta: str | None = None
    dataAtualizacao: str | None = None
    dataAtualizacaoGlobal: str | None = None
    justificativaPresencial: str | None = Field(default=None, max_length=24000)
    linkSistemaOrigem: str | None = Field(default=None, max_length=2000)
    orgaoEntidade: Organization
    unidadeOrgao: Unit | None = None


class PurchaseItem(BaseModel):
    numeroItem: int | None = None
    descricao: str | None = Field(default=None, max_length=24000)
    materialOuServico: str | None = None
    materialOuServicoNome: str | None = None
    criterioJulgamentoNome: str | None = None
    valorTotal: Decimal | None = Field(default=None, allow_inf_nan=False)


item_list = TypeAdapter(Annotated[list[PurchaseItem], Field(max_length=2000)])


def purchase_resource(cnpj: str, year: int, sequence: int) -> str:
    if not re.fullmatch(r"[A-Z0-9]{12}[0-9]{2}", cnpj) or not 2000 <= year <= 2200 or not 1 <= sequence <= 9_999_999_999:
        raise PncpError("Informe um identificador válido de contratação do PNCP.", 422)
    return f"{DOCUMENTS_API}/{cnpj}/compras/{year}/{sequence}"


async def fetch_purchase(cnpj: str, year: int, sequence: int) -> dict | None:
    status, data = await fetch_json(purchase_resource(cnpj, year, sequence), limit=1024 * 1024, deadline=25)
    if status == 204:
        return None
    try:
        detail = PurchaseDetail.model_validate(data)
    except ValidationError as exc:
        raise PncpError("O PNCP retornou a contratação em formato inesperado.") from exc
    if detail.orgaoEntidade.cnpj != cnpj:
        raise PncpError("O PNCP retornou uma contratação de outro órgão.")
    return detail.model_dump(mode="json")


async def fetch_items(cnpj: str, year: int, sequence: int) -> list[dict]:
    url = purchase_resource(cnpj, year, sequence) + "/itens"
    try:
        status, data = await fetch_json(url, params={"pagina": 1, "tamanhoPagina": 1000}, limit=4 * 1024 * 1024, deadline=25)
    except PncpError as exc:
        if exc.status == 504:
            raise
        status, data = await fetch_json(url, limit=4 * 1024 * 1024, deadline=25)
    if status == 204 or data is None:
        return []
    if isinstance(data, dict):  # Algumas versões devolvem a lista paginada.
        data = data.get("data") or data.get("itens") or []
    try:
        return [item.model_dump(mode="json") for item in item_list.validate_python(data)]
    except ValidationError as exc:
        raise PncpError("O PNCP retornou os itens em formato inesperado.") from exc
