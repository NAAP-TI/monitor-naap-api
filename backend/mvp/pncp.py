import asyncio
import json
from datetime import date
from decimal import Decimal
from typing import Annotated

import httpx
from pydantic import BaseModel, Field, ValidationError, model_validator

PUBLICATION_URL = "https://pncp.gov.br/api/consulta/v1/contratacoes/publicacao"
DETAIL_URL = "https://pncp.gov.br/api/consulta/v1/orgaos"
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
    ufSigla: str | None = None
    municipioNome: str | None = None
    nomeUnidade: str | None = None


class Organization(BaseModel):
    cnpj: str = Field(pattern=r"^[A-Z0-9]{12}[0-9]{2}$")
    razaoSocial: str | None = None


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
        }


class Page(BaseModel):
    data: list[Procurement] = Field(max_length=10)
    totalRegistros: int = Field(ge=0)
    totalPaginas: int = Field(ge=0)
    numeroPagina: int = Field(ge=1)


class PncpError(Exception):
    def __init__(self, message: str, status: int = 502):
        super().__init__(message)
        self.status = status


async def fetch_page(search: Search) -> dict:
    try:
        async with (
            asyncio.timeout(55),
            httpx.AsyncClient(
                timeout=httpx.Timeout(48, connect=8),
                follow_redirects=False,
                headers={"Accept": "application/json", "User-Agent": "NAAP-Monitor/0.1"},
            ) as client,
        ):
            async with client.stream("GET", PUBLICATION_URL, params=search.pncp_params()) as response:
                if response.status_code == 204:
                    return {"items": [], "total": None if search.page > 1 else 0,
                            "pages": None if search.page > 1 else 0, "page": search.page}
                if response.status_code != 200:
                    raise PncpError(f"O PNCP respondeu com HTTP {response.status_code}.")
                if "application/json" not in response.headers.get("content-type", ""):
                    raise PncpError("O PNCP respondeu em um formato inesperado.")
                content = bytearray()
                async for chunk in response.aiter_bytes(16384):
                    content.extend(chunk)
                    if len(content) > 2 * 1024 * 1024:
                        raise PncpError("A resposta do PNCP excedeu o limite desta consulta.")
        result = Page.model_validate(json.loads(content, parse_float=Decimal))
    except (TimeoutError, httpx.TimeoutException) as exc:
        raise PncpError("O PNCP não respondeu dentro do tempo limite.", 504) from exc
    except httpx.HTTPError as exc:
        raise PncpError("A conexão com o PNCP falhou.") from exc
    except (ValidationError, ValueError, RecursionError) as exc:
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
