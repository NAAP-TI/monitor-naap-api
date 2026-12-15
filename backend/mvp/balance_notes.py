"""Notas explicativas por modelos e campos vinculados (Análise de balanços > Notas explicativas).

Funciona sem IA: o contador escolhe modelos de notas do setor público (NBC TSP, MCASP, Lei 4.320/64 e o CTSP 02),
o texto traz campos vinculados aos valores dos demonstrativos ({{bp.caixa_equivalentes}}, {{ind.liquidez_corrente}},
{{frase.resultado_orcamentario}}) e quadros comparativos ([[tabela:bp_ativo]]). Os campos são resolvidos na prévia e
na exportação, então corrigir um valor ou trazer o exercício anterior atualiza todas as notas sem reescrever nada.

Valores ausentes nunca são estimados: viram [COMPLETAR: ...] para o contador preencher.
"""
import re
import unicodedata
from datetime import date
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from psycopg.types.json import Jsonb
from pydantic import Field, StringConstraints

from . import auth, balance, balance_rules, docx_writer

router = APIRouter(prefix="/api/balancos")
Session = Annotated[auth.Session, Depends(auth.require_session)]

# Prefixo curto usado nos campos ({{bp.ativo_total}}) → seção de balance_rules.FIELDS.
SECTIONS = {"bo": "orcamentario", "bf": "financeiro", "bp": "patrimonial", "dvp": "dvp", "dfc": "dfc"}
PREFIX = {section: prefix for prefix, section in SECTIONS.items()}
# A seção "anterior" (colunas comparativas lidas pela IA) espelha estes campos do exercício anterior.
MIRROR = {"ativo_total": "patrimonial", "ativo_circulante": "patrimonial", "caixa_equivalentes": "patrimonial",
          "passivo_circulante": "patrimonial", "passivo_nao_circulante": "patrimonial",
          "patrimonio_liquido": "patrimonial", "vpa_total": "dvp", "vpd_total": "dvp",
          "receita_realizada": "orcamentario", "despesa_empenhada": "orcamentario"}
TOKEN = re.compile(r"\{\{\s*([a-z0-9_.]+)\s*\}\}")
TABLE_LINE = re.compile(r"^\s*\[\[\s*tabela:([a-z0-9_]+)\s*\]\]\s*$")
MARK = re.compile(r"\[COMPLETAR[^\]]*\]")


# ---------- Valores do exercício anterior ----------

def clean_previous(raw) -> dict:
    """Mesmo formato dos valores do exercício, só para os demonstrativos (sem a seção "anterior")."""
    values = balance_rules.clean_values({section: (raw or {}).get(section) for section in SECTIONS.values()}
                                        if isinstance(raw, dict) else {})
    return {section: values[section] for section in SECTIONS.values()}


def with_previous(values: dict, previous: dict | None) -> tuple[dict, dict]:
    """Sincroniza a seção "anterior" com o exercício anterior completo.

    previous informado (tela de valores) manda; sem ele (leitura da IA), o exercício anterior nasce das colunas
    comparativas que a IA leu.
    """
    values = {section: dict(fields) for section, fields in values.items()}
    if previous is None:
        previous = clean_previous({})
        for key, section in MIRROR.items():
            previous[section][key] = values["anterior"].get(key)
    else:
        previous = clean_previous(previous)
        for key, section in MIRROR.items():
            values["anterior"][key] = previous[section][key]
    return values, previous


def previous_of(extraction: dict | None) -> dict:
    extraction = extraction or {}
    if isinstance(extraction.get("anteriores"), dict):
        return clean_previous(extraction["anteriores"])
    values = balance_rules.clean_values(extraction.get("valores"))
    return with_previous(values, None)[1]


# ---------- Formatação pt-BR ----------

def _br(number: float, decimals: int) -> str:
    return f"{number:,.{decimals}f}".replace(",", "_").replace(".", ",").replace("_", ".")


def money(value: float) -> str:
    return ("-R$ " if value < 0 else "R$ ") + _br(abs(value), 2)


def percent(value: float) -> str:
    return _br(value * 100, 1) + "%"


def ratio(value: float) -> str:
    return _br(value, 2)


FORMAT = {"money": money, "pct": percent, "ratio": ratio}


def fmt(value, kind: str) -> str:
    if value is None:
        return "—"
    return FORMAT.get(kind, str)(value) if kind in FORMAT else str(value)


def variation(current, previous):
    if current is None or previous is None or previous == 0:
        return None
    return (current - previous) / abs(previous)


# ---------- Contexto: todos os campos de uma análise ----------

class Context:
    """Valores, indicadores e frases prontas de uma análise. Cada campo tem rótulo, valor e texto."""

    def __init__(self, analysis: dict):
        extraction = analysis.get("extraction") or {}
        self.year = int(analysis.get("year") or date.today().year - 1)
        self.client = str(analysis.get("client") or "")
        self.cnpj = analysis.get("cnpj")
        self.values = balance_rules.clean_values(extraction.get("valores"))
        self.previous = previous_of(extraction)
        self.indicators = {item["key"]: item for item in (analysis.get("indicators") or []) if isinstance(item, dict)}
        self.fields: dict[str, dict] = {}
        self._build()

    def current(self, section: str, key: str):
        return self.values[section][key]

    def prior(self, section: str, key: str):
        return self.previous[section][key]

    def add(self, key: str, group: str, label: str, value, kind: str, text: str | None = None):
        self.fields[key] = {"key": key, "group": group, "label": label, "value": value, "kind": kind,
                            "text": text if text is not None else (fmt(value, kind) if value is not None else None)}

    def _build(self):
        y, p = self.year, self.year - 1
        self.add("entidade", "Entidade", "Nome da entidade", self.client or None, "text")
        self.add("cnpj", "Entidade", "CNPJ", self.cnpj, "text", _cnpj(self.cnpj) if self.cnpj else None)
        self.add("exercicio", "Entidade", "Exercício", y, "text", str(y))
        self.add("exercicio_anterior", "Entidade", "Exercício anterior", p, "text", str(p))
        self.add("data_encerramento", "Entidade", "Data de encerramento", y, "text", f"31 de dezembro de {y}")
        self.add("data_encerramento_anterior", "Entidade", "Data de encerramento anterior", p, "text",
                 f"31 de dezembro de {p}")
        for section, (title, fields) in balance_rules.FIELDS.items():
            if section not in PREFIX:
                continue
            prefix = PREFIX[section]
            for key, label in fields:
                now, before = self.current(section, key), self.prior(section, key)
                base = f"{prefix}.{key}"
                self.add(base, title, f"{label} ({y})", now, "money")
                self.add(f"{base}.anterior", title, f"{label} ({p})", before, "money")
                self.add(f"{base}.variacao", title, f"{label}: variação {p}→{y}", variation(now, before), "pct")
                diff = now - before if now is not None and before is not None else None
                self.add(f"{base}.diferenca", title, f"{label}: diferença {p}→{y}", diff, "money")
        for key, item in self.indicators.items():
            self.add(f"ind.{key}", "Indicadores", item.get("name", key), item.get("value"), item.get("kind", "ratio"))
        for key, (label, builder) in PHRASES.items():
            text = builder(self)
            self.add(f"frase.{key}", "Frases prontas", label, text, "text", text)

    def missing_label(self, key: str) -> str:
        field = self.fields.get(key)
        return field["label"] if field else f"campo desconhecido {{{{{key}}}}}"

    def text(self, key: str) -> tuple[str, bool]:
        field = self.fields.get(key)
        if field and field["text"] is not None:
            return field["text"], True
        return f"[COMPLETAR: {self.missing_label(key)}]", False

    def catalog(self) -> list[dict]:
        return [{"key": item["key"], "group": item["group"], "label": item["label"], "text": item["text"]}
                for item in self.fields.values()]


def _cnpj(value: str) -> str:
    return f"{value[:2]}.{value[2:5]}.{value[5:8]}/{value[8:12]}-{value[12:]}" if len(value) == 14 else value


# ---------- Frases prontas (regras, sem IA) ----------

def _need(ctx: Context, *pairs) -> list | None:
    values = [ctx.current(section, key) for section, key in pairs]
    return None if any(value is None for value in values) else values


def phrase_budget_result(ctx: Context):
    found = _need(ctx, ("orcamentario", "receita_realizada"), ("orcamentario", "despesa_empenhada"))
    if not found:
        return None
    revenue, expense = found
    result = revenue - expense
    text = (f"No exercício de {ctx.year}, a receita realizada somou {money(revenue)} e a despesa empenhada "
            f"{money(expense)}, ")
    if result >= 0:
        return text + f"resultando em superávit orçamentário de {money(result)}."
    text += f"resultando em déficit orçamentário de {money(-result)}."
    cover = ctx.current("orcamentario", "saldo_exercicios_anteriores")
    if cover:
        text += (f" O déficit foi coberto, no todo ou em parte, pela utilização de {money(cover)} de superávit "
                 f"financeiro de exercícios anteriores na abertura de créditos adicionais (Lei 4.320/64, art. 43, "
                 f"§ 1º, I), recurso que ingressou em exercício anterior e não compõe a receita de {ctx.year}.")
    return text


def phrase_revenue(ctx: Context):
    found = _need(ctx, ("orcamentario", "receita_realizada"), ("orcamentario", "receita_prevista_atualizada"))
    if not found or not found[1]:
        return None
    realized, forecast = found
    share = realized / forecast
    gap = realized - forecast
    side = "excesso de arrecadação" if gap >= 0 else "frustração de arrecadação"
    return (f"A receita realizada correspondeu a {percent(share)} da previsão atualizada ({money(forecast)}), "
            f"com {side} de {money(abs(gap))}.")


def phrase_expense(ctx: Context):
    found = _need(ctx, ("orcamentario", "despesa_empenhada"), ("orcamentario", "dotacao_atualizada"))
    if not found or not found[1]:
        return None
    committed, authorized = found
    text = (f"Foram empenhados {money(committed)}, {percent(committed / authorized)} da dotação atualizada de "
            f"{money(authorized)}, restando economia orçamentária de {money(authorized - committed)}.")
    settled, paid = ctx.current("orcamentario", "despesa_liquidada"), ctx.current("orcamentario", "despesa_paga")
    if settled is not None and paid is not None:
        text += f" Do total empenhado, {money(settled)} foram liquidados e {money(paid)} pagos no exercício."
    return text


def phrase_payables(ctx: Context):
    processed = ctx.current("financeiro", "inscricao_rp_processados")
    unprocessed = ctx.current("financeiro", "inscricao_rp_nao_processados")
    if processed is None and unprocessed is None:
        found = _need(ctx, ("orcamentario", "despesa_empenhada"), ("orcamentario", "despesa_paga"))
        if not found:
            return None
        return (f"A despesa empenhada e não paga no exercício, de {money(found[0] - found[1])}, foi inscrita em "
                f"restos a pagar (Lei 4.320/64, art. 36).")
    total = (processed or 0) + (unprocessed or 0)
    parts = []
    if processed is not None:
        parts.append(f"{money(processed)} processados")
    if unprocessed is not None:
        parts.append(f"{money(unprocessed)} não processados")
    return (f"Foram inscritos em restos a pagar {money(total)} ({' e '.join(parts)}), relativos a despesas "
            f"empenhadas e não pagas até {date(ctx.year, 12, 31).strftime('%d/%m/%Y')} (Lei 4.320/64, art. 36).")


def phrase_financial_surplus(ctx: Context):
    found = _need(ctx, ("patrimonial", "ativo_financeiro"), ("patrimonial", "passivo_financeiro"))
    if not found:
        return None
    assets, liabilities = found
    result = assets - liabilities
    if result >= 0:
        return (f"O ativo financeiro ({money(assets)}) superou o passivo financeiro ({money(liabilities)}), apurando "
                f"superávit financeiro de {money(result)} em 31/12/{ctx.year}, que poderá ser utilizado como fonte "
                f"para abertura de créditos adicionais no exercício seguinte, observada a vinculação por fonte de "
                f"recursos (Lei 4.320/64, art. 43, § 2º).")
    return (f"O passivo financeiro ({money(liabilities)}) superou o ativo financeiro ({money(assets)}), apurando "
            f"déficit financeiro de {money(-result)} em 31/12/{ctx.year}.")


def phrase_patrimonial_result(ctx: Context):
    found = _need(ctx, ("dvp", "vpa_total"), ("dvp", "vpd_total"))
    if not found:
        return None
    increases, decreases = found
    result = increases - decreases
    kind = "superávit" if result >= 0 else "déficit"
    return (f"As variações patrimoniais aumentativas somaram {money(increases)} e as diminutivas {money(decreases)}, "
            f"resultando em {kind} patrimonial de {money(abs(result))} no exercício de {ctx.year}.")


def phrase_cash(ctx: Context):
    now = ctx.current("patrimonial", "caixa_equivalentes")
    before = ctx.prior("patrimonial", "caixa_equivalentes")
    if now is None:
        return None
    if before is None:
        return f"O saldo de caixa e equivalentes de caixa era de {money(now)} em 31/12/{ctx.year}."
    change = variation(now, before)
    trend = "aumento" if now >= before else "redução"
    return (f"O saldo de caixa e equivalentes de caixa passou de {money(before)} em 31/12/{ctx.year - 1} para "
            f"{money(now)} em 31/12/{ctx.year}, {trend} de {money(abs(now - before))}"
            + (f" ({percent(abs(change))})." if change is not None else "."))


def phrase_liquidity(ctx: Context):
    current = ctx.indicators.get("liquidez_corrente")
    if not current:
        return None
    text = f"O índice de liquidez corrente foi de {ratio(current['value'])}"
    immediate = ctx.indicators.get("liquidez_imediata")
    if immediate:
        text += f" e o de liquidez imediata, {ratio(immediate['value'])}"
    return text + ("; o ativo circulante cobre as obrigações de curto prazo." if current["value"] >= 1
                   else "; o ativo circulante não cobre integralmente as obrigações de curto prazo.")


def phrase_equity(ctx: Context):
    now = ctx.current("patrimonial", "patrimonio_liquido")
    before = ctx.prior("patrimonial", "patrimonio_liquido")
    if now is None:
        return None
    text = f"O patrimônio líquido totalizou {money(now)} em 31/12/{ctx.year}"
    if before is not None:
        text += f", ante {money(before)} em 31/12/{ctx.year - 1}"
    result = ctx.current("patrimonial", "resultado_exercicio_pl")
    if result is not None:
        text += f", incluindo o resultado do exercício de {money(result)}"
    return text + "."


def phrase_cash_flow(ctx: Context):
    found = _need(ctx, ("dfc", "fluxo_operacional"), ("dfc", "fluxo_investimento"), ("dfc", "fluxo_financiamento"))
    if not found:
        return None
    operating, investing, financing = found
    total = operating + investing + financing
    return (f"As atividades operacionais geraram fluxo líquido de {money(operating)}, as de investimento "
            f"{money(investing)} e as de financiamento {money(financing)}, com geração líquida de caixa de "
            f"{money(total)} no exercício.")


PHRASES = {
    "resultado_orcamentario": ("Resultado orçamentário (frase)", phrase_budget_result),
    "execucao_receita": ("Execução da receita (frase)", phrase_revenue),
    "execucao_despesa": ("Execução da despesa (frase)", phrase_expense),
    "restos_a_pagar": ("Inscrição de restos a pagar (frase)", phrase_payables),
    "superavit_financeiro": ("Superávit/déficit financeiro (frase)", phrase_financial_surplus),
    "resultado_patrimonial": ("Resultado patrimonial (frase)", phrase_patrimonial_result),
    "variacao_caixa": ("Variação do caixa (frase)", phrase_cash),
    "liquidez": ("Liquidez (frase)", phrase_liquidity),
    "patrimonio_liquido": ("Patrimônio líquido (frase)", phrase_equity),
    "fluxos_caixa": ("Fluxos de caixa (frase)", phrase_cash_flow),
}


# ---------- Quadros ----------

def _rows(section: str, *keys: str) -> list[tuple[str, str]]:
    return [(section, key) for key in keys]


# (título, tipo, linhas). Tipo "comparativo": exercício × anterior × variação. "execucao": previsto × executado.
TABLES: dict[str, tuple[str, str, list]] = {
    "bp_ativo": ("Composição do ativo", "comparativo", _rows(
        "patrimonial", "caixa_equivalentes", "creditos_curto_prazo", "estoques", "ativo_circulante",
        "realizavel_longo_prazo", "investimentos", "imobilizado", "intangivel", "ativo_nao_circulante",
        "ativo_total")),
    "bp_passivo": ("Composição do passivo e do patrimônio líquido", "comparativo", _rows(
        "patrimonial", "passivo_circulante", "provisoes_longo_prazo", "passivo_nao_circulante",
        "resultado_exercicio_pl", "patrimonio_liquido", "passivo_pl_total")),
    "bp_imobilizado": ("Ativo imobilizado e intangível", "comparativo", _rows(
        "patrimonial", "imobilizado", "intangivel")),
    "bp_caixa": ("Caixa e equivalentes de caixa", "comparativo", _rows("patrimonial", "caixa_equivalentes")),
    "bp_lei4320": ("Ativos e passivos financeiros e permanentes (Lei 4.320/64)", "comparativo", _rows(
        "patrimonial", "ativo_financeiro", "passivo_financeiro", "superavit_financeiro_informado",
        "ativo_permanente", "passivo_permanente")),
    "bo_execucao": ("Execução orçamentária", "execucao", [
        ("Receita", ("orcamentario", "receita_prevista_atualizada"), ("orcamentario", "receita_realizada")),
        ("Receitas correntes", None, ("orcamentario", "receitas_correntes_realizadas")),
        ("Receitas de capital", None, ("orcamentario", "receitas_capital_realizadas")),
        ("Despesa", ("orcamentario", "dotacao_atualizada"), ("orcamentario", "despesa_empenhada")),
        ("Despesas correntes", None, ("orcamentario", "despesas_correntes_empenhadas")),
        ("Despesas de capital", None, ("orcamentario", "despesas_capital_empenhadas")),
    ]),
    "bo_receita": ("Receita orçamentária", "comparativo", _rows(
        "orcamentario", "receita_prevista_inicial", "receita_prevista_atualizada", "receitas_correntes_realizadas",
        "receitas_capital_realizadas", "receita_realizada")),
    "bo_despesa": ("Despesa orçamentária", "comparativo", _rows(
        "orcamentario", "dotacao_inicial", "dotacao_atualizada", "despesas_correntes_empenhadas",
        "despesas_capital_empenhadas", "despesa_empenhada", "despesa_liquidada", "despesa_paga")),
    "restos_a_pagar": ("Restos a pagar", "comparativo", _rows(
        "financeiro", "inscricao_rp_processados", "inscricao_rp_nao_processados", "pagamento_rp_processados",
        "pagamento_rp_nao_processados")),
    "bf": ("Balanço Financeiro", "comparativo", _rows(
        "financeiro", "receita_orcamentaria", "transferencias_recebidas", "recebimentos_extraorcamentarios",
        "saldo_exercicio_anterior", "total_ingressos", "despesa_orcamentaria", "transferencias_concedidas",
        "pagamentos_extraorcamentarios", "saldo_exercicio_seguinte", "total_dispendios")),
    "dvp": ("Variações patrimoniais", "comparativo", _rows(
        "dvp", "vpa_tributarias", "vpa_transferencias", "vpa_total", "vpd_pessoal", "vpd_previdencia",
        "vpd_bens_servicos", "vpd_depreciacao", "vpd_transferencias", "vpd_total",
        "resultado_patrimonial_informado")),
    "dfc": ("Fluxos de caixa", "comparativo", _rows(
        "dfc", "fluxo_operacional", "fluxo_investimento", "fluxo_financiamento", "geracao_liquida_caixa",
        "caixa_inicial", "caixa_final")),
    "indicadores": ("Indicadores do exercício", "indicadores", []),
}
LABELS = {(section, key): label for section, (_t, fields) in balance_rules.FIELDS.items() for key, label in fields}


def table(ctx: Context, key: str) -> dict | None:
    if key not in TABLES:
        return None
    title, kind, rows = TABLES[key]
    y, p = str(ctx.year), str(ctx.year - 1)
    if kind == "comparativo":
        body = []
        for section, field in rows:
            now, before = ctx.current(section, field), ctx.prior(section, field)
            if now is None and before is None:
                continue
            change = variation(now, before)
            body.append([LABELS[(section, field)], fmt(now, "money"), fmt(before, "money"),
                         percent(change) if change is not None else "—"])
        return {"type": "table", "key": key, "title": title, "columns": ["Descrição", y, p, "Variação"],
                "rows": body, "numeric": [1, 2, 3]}
    if kind == "execucao":
        body = []
        for label, planned_ref, done_ref in rows:
            planned = ctx.current(*planned_ref) if planned_ref else None
            done = ctx.current(*done_ref)
            if planned is None and done is None:
                continue
            share = done / planned if planned and done is not None else None
            body.append([label, fmt(planned, "money"), fmt(done, "money"),
                         percent(share) if share is not None else "—",
                         fmt(done - planned, "money") if planned is not None and done is not None else "—"])
        return {"type": "table", "key": key, "title": title,
                "columns": ["Descrição", "Previsto/autorizado", "Realizado/empenhado", "Execução", "Diferença"],
                "rows": body, "numeric": [1, 2, 3, 4]}
    body = [[item["name"], fmt(item["value"], item["kind"]), item.get("formula", "")]
            for item in ctx.indicators.values()]
    return {"type": "table", "key": key, "title": title, "columns": ["Indicador", y, "Cálculo"], "rows": body,
            "numeric": [1]}


# ---------- Renderização ----------

def render_text(ctx: Context, text: str) -> tuple[str, list[str]]:
    missing = []

    def replace(match):
        value, ok = ctx.text(match.group(1))
        if not ok:
            missing.append(ctx.missing_label(match.group(1)))
        return value

    result = TOKEN.sub(replace, text)
    missing += [mark[len("[COMPLETAR"):].strip(" :]") or "trecho" for mark in MARK.findall(text)]
    return result, missing


def render_note(ctx: Context, note: dict) -> dict:
    blocks, missing, paragraph = [], [], []

    def flush():
        if paragraph:
            rendered, absent = render_text(ctx, "\n".join(paragraph))
            missing.extend(absent)
            blocks.append({"type": "p", "text": rendered})
            paragraph.clear()

    for line in str(note.get("text") or "").replace("\r\n", "\n").split("\n"):
        found = TABLE_LINE.match(line)
        if found:
            flush()
            block = table(ctx, found.group(1))
            if block is None:
                blocks.append({"type": "p", "text": f"[COMPLETAR: quadro desconhecido {found.group(1)}]"})
                missing.append(f"quadro desconhecido {found.group(1)}")
            elif not block["rows"]:
                blocks.append({"type": "p", "text": f"[COMPLETAR: valores do quadro “{block['title']}”]"})
                missing.append(f"valores do quadro “{block['title']}”")
            else:
                blocks.append(block)
        elif line.strip():
            paragraph.append(line)
        else:
            flush()
    flush()
    title, absent = render_text(ctx, str(note.get("title") or ""))
    return {"title": title, "blocks": blocks, "missing": missing + absent}


def render(ctx: Context, notes: list[dict]) -> list[dict]:
    return [render_note(ctx, note) for note in notes]


def plain(rendered: list[dict]) -> str:
    """Texto corrido das notas (para copiar), com quadros separados por tabulação."""
    parts = []
    for number, note in enumerate(rendered, start=1):
        lines = [f"Nota {number} – {note['title']}", ""]
        for block in note["blocks"]:
            if block["type"] == "p":
                lines += [block["text"], ""]
            else:
                lines += [block["title"], "\t".join(block["columns"]), *("\t".join(row) for row in block["rows"]), ""]
        parts.append("\n".join(lines).rstrip())
    return "\n\n\n".join(parts)


# ---------- Modelos de notas ----------

def _has(*refs):
    def check(ctx: Context) -> bool:
        return any(ctx.current(section, key) not in (None, 0) or ctx.prior(section, key) not in (None, 0)
                   for section, key in refs)
    return check


def _always(_ctx: Context) -> bool:
    return True


def _never(_ctx: Context) -> bool:
    return False


# Ordem do CTSP 02: contexto operacional e base de preparação primeiro; depois itens patrimoniais (prioridade do
# item 31), com a política contábil junto da nota do item (item 34), e por fim orçamento, fluxos e eventos.
MODELS: list[dict] = [
    {"key": "contexto", "group": "Gerais", "title": "Contexto operacional", "when": _always,
     "hint": "Quem é a entidade, lei de criação, natureza jurídica, finalidade e estrutura.",
     "text": """{{entidade}}, inscrita no CNPJ {{cnpj}}, é [COMPLETAR: natureza jurídica, ex.: órgão da administração direta do Município / autarquia / fundação / fundo], criada pela [COMPLETAR: lei de criação], com sede em [COMPLETAR: endereço].

A entidade tem por finalidade [COMPLETAR: missão e principais atividades/serviços prestados]. Suas atividades são financiadas principalmente por [COMPLETAR: tributos, transferências constitucionais e voluntárias, receitas próprias].

As demonstrações contábeis abrangem [COMPLETAR: órgãos e entidades incluídos ou "somente a própria entidade"] e foram aprovadas por [COMPLETAR: autoridade responsável] em [COMPLETAR: data de autorização para emissão]."""},
    {"key": "base_preparacao", "group": "Gerais", "title": "Base de preparação e declaração de conformidade",
     "when": _always,
     "hint": "Declaração de conformidade explícita (NBC TSP 11), normas aplicadas e moeda de apresentação.",
     "text": """As demonstrações contábeis do exercício de {{exercicio}} foram elaboradas em conformidade com as Normas Brasileiras de Contabilidade Aplicadas ao Setor Público (NBC TSP), com o Manual de Contabilidade Aplicada ao Setor Público (MCASP) editado pela Secretaria do Tesouro Nacional, com a Lei nº 4.320/1964 e com a Lei Complementar nº 101/2000 (LRF). [COMPLETAR: se alguma exigência das NBC TSP não foi atendida, retire a frase anterior e informe quais exigências e por quê (NBC TSP 11, item 28)]

O conjunto compreende o Balanço Orçamentário, o Balanço Financeiro, o Balanço Patrimonial, a Demonstração das Variações Patrimoniais, a Demonstração dos Fluxos de Caixa [COMPLETAR: e a Demonstração das Mutações do Patrimônio Líquido, se elaborada] e estas notas explicativas, com valores comparativos de {{exercicio_anterior}}.

Os valores estão expressos em reais (R$), moeda funcional da entidade, e foram extraídos do sistema [COMPLETAR: sistema contábil utilizado]. A base de mensuração é o custo histórico, exceto quando indicado de outra forma na nota do respectivo item."""},
    {"key": "caixa", "group": "Balanço Patrimonial", "title": "Caixa e equivalentes de caixa",
     "when": _has(("patrimonial", "caixa_equivalentes")),
     "hint": "Saldo comparativo, composição por tipo de conta e recursos vinculados.",
     "text": """Política contábil: compreende numerário em espécie, depósitos bancários disponíveis e aplicações financeiras de liquidez imediata, com risco insignificante de mudança de valor, mensuradas pelo valor original acrescido dos rendimentos auferidos até a data do balanço.

{{frase.variacao_caixa}}

[[tabela:bp_caixa]]

Do saldo, [COMPLETAR: valor] corresponde a recursos vinculados (saúde, educação, RPPS, convênios e outras fontes), cuja utilização está restrita às finalidades da respectiva fonte de recursos. [COMPLETAR: composição por banco/tipo de aplicação, se relevante]"""},
    {"key": "creditos", "group": "Balanço Patrimonial", "title": "Créditos a curto prazo",
     "when": _has(("patrimonial", "creditos_curto_prazo")),
     "hint": "Créditos tributários e não tributários, dívida ativa e ajuste para perdas.",
     "text": """Política contábil: os créditos tributários e não tributários são reconhecidos pelo regime de competência, quando há o fato gerador e a mensuração confiável, e apresentados líquidos do ajuste para perdas estimadas, calculado com base em [COMPLETAR: metodologia, ex.: média histórica de recebimento dos últimos exercícios].

Os créditos a curto prazo somaram {{bp.creditos_curto_prazo}} em {{data_encerramento}} ({{bp.creditos_curto_prazo.anterior}} em {{exercicio_anterior}}).

[COMPLETAR: composição por natureza (IPTU, ISS, dívida ativa, transferências a receber), valor do ajuste para perdas e movimentação da dívida ativa no exercício]"""},
    {"key": "estoques", "group": "Balanço Patrimonial", "title": "Estoques",
     "when": _has(("patrimonial", "estoques")),
     "hint": "Critério de mensuração (NBC TSP 04) e composição.",
     "text": """Política contábil: os estoques são mensurados pelo custo de aquisição ou produção e, na saída, pelo custo médio ponderado (Lei 4.320/64, art. 106, III), ajustados quando o valor de realização for menor (NBC TSP 04).

O saldo de estoques foi de {{bp.estoques}} em {{data_encerramento}}, variação de {{bp.estoques.variacao}} em relação a {{exercicio_anterior}}.

[COMPLETAR: composição (material de consumo, medicamentos, merenda, combustíveis) e controle por almoxarifado]"""},
    {"key": "imobilizado", "group": "Balanço Patrimonial", "title": "Imobilizado",
     "when": _has(("patrimonial", "imobilizado")),
     "hint": "Critérios de reconhecimento, depreciação e reavaliação (NBC TSP 07) e movimentação.",
     "text": """Política contábil: o imobilizado é reconhecido pelo custo de aquisição, construção ou produção, deduzido da depreciação acumulada e das perdas por redução ao valor recuperável (NBC TSP 07). A depreciação é calculada pelo método [COMPLETAR: linear / soma dos dígitos / unidades produzidas], com base na vida útil e no valor residual definidos em [COMPLETAR: ato normativo ou tabela adotada]. Bens de uso comum e de infraestrutura [COMPLETAR: são / ainda não são] reconhecidos no ativo.

[[tabela:bp_imobilizado]]

No exercício, a depreciação, amortização e exaustão reconhecidas na DVP somaram {{dvp.vpd_depreciacao}}.

[COMPLETAR: movimentação por classe (saldo inicial, aquisições, baixas, depreciação, reavaliação, saldo final), bens cedidos/recebidos em cessão, inventário físico realizado e eventual reavaliação no exercício]"""},
    {"key": "intangivel", "group": "Balanço Patrimonial", "title": "Intangível",
     "when": _has(("patrimonial", "intangivel")),
     "hint": "Softwares e direitos de uso (NBC TSP 08).",
     "text": """Política contábil: o intangível é mensurado pelo custo, deduzido da amortização acumulada quando a vida útil for definida (NBC TSP 08).

O saldo do intangível foi de {{bp.intangivel}} em {{data_encerramento}} ({{bp.intangivel.anterior}} em {{exercicio_anterior}}).

[COMPLETAR: composição (softwares, licenças, direitos de uso) e critério de amortização]"""},
    {"key": "passivo_circulante", "group": "Balanço Patrimonial", "title": "Obrigações de curto prazo",
     "when": _has(("patrimonial", "passivo_circulante")),
     "hint": "Fornecedores, obrigações trabalhistas, empréstimos e demais exigibilidades.",
     "text": """O passivo circulante somou {{bp.passivo_circulante}} em {{data_encerramento}}, ante {{bp.passivo_circulante.anterior}} em {{exercicio_anterior}} (variação de {{bp.passivo_circulante.variacao}}).

{{frase.liquidez}}

[COMPLETAR: composição por natureza (fornecedores, pessoal e encargos, consignações, empréstimos e financiamentos, precatórios) e prazos relevantes]"""},
    {"key": "provisoes", "group": "Balanço Patrimonial", "title": "Provisões e passivo atuarial (RPPS)",
     "when": _has(("patrimonial", "provisoes_longo_prazo")),
     "hint": "Provisões de longo prazo, inclusive a provisão matemática previdenciária (NBC TSP 03 e 15).",
     "text": """Política contábil: as provisões são reconhecidas quando há obrigação presente decorrente de evento passado, saída de recursos provável e estimativa confiável do valor (NBC TSP 03). A provisão matemática previdenciária é registrada com base na avaliação atuarial (NBC TSP 15).

As provisões de longo prazo totalizaram {{bp.provisoes_longo_prazo}} em {{data_encerramento}} ({{bp.provisoes_longo_prazo.anterior}} em {{exercicio_anterior}}).

[COMPLETAR: data-base e responsável pela avaliação atuarial, principais premissas (taxa de juros, tábua de mortalidade, crescimento salarial), plano de amortização do déficit atuarial e demais provisões (riscos trabalhistas, cíveis)]"""},
    {"key": "patrimonio_liquido", "group": "Balanço Patrimonial", "title": "Patrimônio líquido",
     "when": _has(("patrimonial", "patrimonio_liquido")),
     "hint": "Composição do PL, resultado do exercício e ajustes de exercícios anteriores.",
     "text": """{{frase.patrimonio_liquido}}

[[tabela:bp_passivo]]

[COMPLETAR: ajustes de exercícios anteriores reconhecidos diretamente no PL (natureza, valor e motivo), se houver (NBC TSP 23)]"""},
    {"key": "lei4320", "group": "Balanço Patrimonial", "title": "Ativos e passivos financeiros e permanentes e superávit financeiro",
     "when": _has(("patrimonial", "ativo_financeiro"), ("patrimonial", "passivo_financeiro")),
     "hint": "Quadro da Lei 4.320/64 e superávit financeiro por fonte.",
     "text": """[[tabela:bp_lei4320]]

{{frase.superavit_financeiro}}

[COMPLETAR: quadro do superávit/déficit financeiro por fonte de recursos, destacando fontes deficitárias]"""},
    {"key": "orcamento", "group": "Balanço Orçamentário", "title": "Execução orçamentária",
     "when": _has(("orcamentario", "receita_realizada"), ("orcamentario", "despesa_empenhada")),
     "hint": "Execução da receita e da despesa, créditos adicionais e resultado orçamentário (NBC TSP 13).",
     "text": """O orçamento do exercício de {{exercicio}} foi aprovado pela [COMPLETAR: Lei Orçamentária Anual nº/ano], que estimou a receita e fixou a despesa em {{bo.receita_prevista_inicial}}. Ao longo do exercício foram abertos créditos adicionais que elevaram a dotação para {{bo.dotacao_atualizada}}.

[[tabela:bo_execucao]]

{{frase.execucao_receita}}

{{frase.execucao_despesa}}

{{frase.resultado_orcamentario}}

[COMPLETAR: créditos adicionais abertos por tipo (suplementares, especiais, extraordinários) e fonte (superávit financeiro, excesso de arrecadação, anulação de dotações, operações de crédito)]"""},
    {"key": "restos_a_pagar", "group": "Balanço Orçamentário", "title": "Restos a pagar",
     "when": _has(("financeiro", "inscricao_rp_processados"), ("financeiro", "inscricao_rp_nao_processados"),
                  ("orcamentario", "despesa_paga")),
     "hint": "Inscrição, pagamento e cancelamento de restos a pagar (Lei 4.320/64, art. 36).",
     "text": """{{frase.restos_a_pagar}}

[[tabela:restos_a_pagar]]

[COMPLETAR: restos a pagar cancelados no exercício (valor e motivo) e disponibilidade de caixa para os inscritos, inclusive em final de mandato (LRF, art. 42)]"""},
    {"key": "balanco_financeiro", "group": "Balanço Financeiro", "title": "Balanço Financeiro",
     "when": _has(("financeiro", "total_ingressos")),
     "hint": "Ingressos e dispêndios e conciliação com o caixa.",
     "text": """O Balanço Financeiro evidencia a receita e a despesa orçamentárias, os recebimentos e pagamentos extraorçamentários e as transferências financeiras, conjugados com os saldos de caixa do exercício anterior e para o exercício seguinte (Lei 4.320/64, art. 103).

[[tabela:bf]]

O saldo para o exercício seguinte, de {{bf.saldo_exercicio_seguinte}}, [COMPLETAR: concilia com o caixa e equivalentes do Balanço Patrimonial ({{bp.caixa_equivalentes}}) / difere do caixa do BP por (explique: depósitos de terceiros, aplicações classificadas em investimentos etc.)]."""},
    {"key": "dvp", "group": "Variações Patrimoniais", "title": "Variações patrimoniais e resultado patrimonial",
     "when": _has(("dvp", "vpa_total"), ("dvp", "vpd_total")),
     "hint": "Principais VPA e VPD e o resultado patrimonial.",
     "text": """{{frase.resultado_patrimonial}}

[[tabela:dvp]]

[COMPLETAR: comentários sobre as variações mais relevantes em relação a {{exercicio_anterior}} (ex.: aumento de transferências recebidas, reajuste de pessoal, reconhecimento de depreciação ou provisões)]"""},
    {"key": "dfc", "group": "Fluxos de Caixa", "title": "Fluxos de caixa",
     "when": _has(("dfc", "geracao_liquida_caixa"), ("dfc", "fluxo_operacional")),
     "hint": "Fluxos por atividade e conciliação com o caixa (NBC TSP 12).",
     "text": """A Demonstração dos Fluxos de Caixa foi elaborada pelo método direto (NBC TSP 12).

{{frase.fluxos_caixa}}

[[tabela:dfc]]"""},
    {"key": "indicadores", "group": "Análise", "title": "Indicadores da gestão", "when": _never,
     "hint": "Quadro dos indicadores calculados pelo sistema (opcional; nem sempre cabe na publicação).",
     "text": """[[tabela:indicadores]]

[COMPLETAR: leitura dos indicadores relevantes para os usuários]"""},
    {"key": "contingencias", "group": "Outras divulgações", "title": "Passivos e ativos contingentes",
     "when": _always,
     "hint": "Processos judiciais e outras incertezas não reconhecidas (NBC TSP 03).",
     "text": """Política contábil: passivos contingentes (obrigações possíveis ou que não atendem aos critérios de reconhecimento) e ativos contingentes prováveis não são reconhecidos no balanço, sendo divulgados nesta nota (NBC TSP 03).

[COMPLETAR: processos judiciais com perda possível, valores estimados, natureza e fase; ou "Não há passivos ou ativos contingentes relevantes a divulgar em {{data_encerramento}}."]"""},
    {"key": "partes_relacionadas", "group": "Outras divulgações", "title": "Partes relacionadas", "when": _never,
     "hint": "Transações com pessoal-chave e entidades relacionadas, quando relevantes (NBC TSP 22).",
     "text": """[COMPLETAR: transações relevantes com partes relacionadas (pessoal-chave da administração, entidades controladas ou sob controle comum), natureza, valores e condições; ou "Não houve transações relevantes com partes relacionadas fora das condições normais da administração pública."]"""},
    {"key": "eventos_subsequentes", "group": "Outras divulgações", "title": "Eventos subsequentes", "when": _always,
     "hint": "Fatos entre o encerramento e a autorização para emissão (NBC TSP 25).",
     "text": """[COMPLETAR: eventos ocorridos entre {{data_encerramento}} e a data de autorização para emissão destas demonstrações que exigiram ajuste ou divulgação; ou "Não ocorreram eventos subsequentes que exigissem ajuste ou divulgação nestas demonstrações contábeis."]"""},
]
MODEL_BY_KEY = {model["key"]: model for model in MODELS}


def model_catalog(ctx: Context) -> list[dict]:
    return [{"key": model["key"], "group": model["group"], "title": model["title"], "hint": model["hint"],
             "suggested": model["when"](ctx)} for model in MODELS]


def notes_from_models(keys: list[str]) -> list[dict]:
    return [{"title": MODEL_BY_KEY[key]["title"], "text": MODEL_BY_KEY[key]["text"]} for key in keys]


def table_catalog() -> list[dict]:
    return [{"key": key, "title": title} for key, (title, _kind, _rows) in TABLES.items()]


# ---------- Exportação ----------

def slug(text: str) -> str:
    ascii_text = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", "-", ascii_text.lower()).strip("-")[:60] or "entidade"


def export_docx(analysis: dict, rendered: list[dict]) -> bytes:
    document = docx_writer.Document()
    document.title("Notas explicativas às demonstrações contábeis")
    document.subtitle(f"{analysis['client']} · Exercício encerrado em 31 de dezembro de {analysis['year']}")
    for number, note in enumerate(rendered, start=1):
        document.heading(f"Nota {number} – {note['title']}")
        for block in note["blocks"]:
            if block["type"] == "p":
                for line in block["text"].split("\n"):
                    document.paragraph(line)
            else:
                document.caption(block["title"])
                document.table(block["columns"], block["rows"], block["numeric"])
        document.space()
    return document.build()


# ---------- Rotas ----------

ModelKey = Literal[tuple(MODEL_BY_KEY)]  # type: ignore[valid-type]


class NoteIn(balance.Strict):
    title: Annotated[str, StringConstraints(max_length=200)]
    text: Annotated[str, StringConstraints(max_length=30000)]


class PreviewIn(balance.Strict):
    notes: list[NoteIn] = Field(max_length=60)


class ModelsIn(balance.Strict):
    models: list[ModelKey] = Field(min_length=1, max_length=len(MODELS))
    mode: Literal["substituir", "acrescentar"] = "acrescentar"
    revision: int = Field(ge=0, le=2147483647)


class CarryIn(balance.Strict):
    revision: int = Field(ge=0, le=2147483647)


class ValuesIn(balance.Strict):
    values: dict[str, dict[str, float | None]]
    previous: dict[str, dict[str, float | None]] | None = None


def load(session: auth.Session, analysis: UUID) -> dict:
    return balance.call("SELECT naap_auth.balance_get(%s, %s)", session.digest, analysis)


def save_values(session: auth.Session, analysis: UUID, item: dict, values, previous) -> dict:
    """Grava valores e recalcula indicadores e conferências. Uma análise sem IA passa a "concluída" aqui."""
    values, previous = with_previous(balance_rules.clean_values(values), previous)
    values, indicators, checks = balance_rules.evaluate(values)
    base = item.get("extraction") or {"entidade": {}, "demonstrativos": [], "fontes": {}, "observacoes": ""}
    extraction = {**base, "valores": values, "anteriores": previous, "editado": True}
    return balance.call("SELECT naap_auth.balance_rules_save(%s, %s, %s, %s, %s)", session.digest, analysis,
                        Jsonb(extraction), Jsonb(indicators), Jsonb(checks))


@router.put("/{analysis}/valores")
def put_values(analysis: UUID, payload: ValuesIn, session: Session, request: Request):
    """Contador corrige ou digita valores (atual e anterior): tudo é recalculado sem nova chamada à IA."""
    balance.writing(request, session)
    item = save_values(session, analysis, load(session, analysis), payload.values, payload.previous)
    return {key: item[key] for key in ("extraction", "indicators", "checks", "status")}


@router.get("/{analysis}/notas/apoio")
def support(analysis: UUID, session: Session):
    """Modelos sugeridos, campos vinculados com o valor atual, quadros e a análise do exercício anterior."""
    balance.member(session)
    item = load(session, analysis)
    ctx = Context(item)
    previous = balance.call("SELECT naap_auth.balance_previous(%s, %s)", session.digest, analysis)
    if previous:
        values = balance_rules.clean_values((previous.get("extraction") or {}).get("valores"))
        previous = {"id": previous["id"], "year": previous["year"], "notes": len(previous.get("notes") or []),
                    "values": {section: values[section] for section in SECTIONS.values()}}
    return {"models": model_catalog(ctx), "fields": ctx.catalog(), "tables": table_catalog(),
            "previous": ctx.previous, "previous_analysis": previous}


@router.post("/{analysis}/notas/previa")
def preview(analysis: UUID, payload: PreviewIn, session: Session):
    balance.member(session)
    ctx = Context(load(session, analysis))
    rendered = render(ctx, [note.model_dump() for note in payload.notes])
    return {"notes": rendered, "missing": sum(len(note["missing"]) for note in rendered), "text": plain(rendered)}


def ready(session: auth.Session, analysis: UUID, item: dict) -> dict:
    """Análise ainda sem resultado (sem IA): passa a concluída com os valores que houver."""
    if item["status"] == "concluida":
        return item
    extraction = item.get("extraction") or {}
    return save_values(session, analysis, item, extraction.get("valores") or {}, previous_of(extraction))


def replace_notes(session: auth.Session, analysis: UUID, item: dict, notes: list[dict], revision: int) -> dict:
    if len(notes) > 60:
        raise HTTPException(422, "Uma análise pode ter até 60 notas. Remova algumas antes de inserir modelos.")
    balance.call("SELECT naap_auth.balance_notes(%s, %s, %s, %s)", session.digest, analysis, Jsonb(notes), revision)
    return load(session, analysis)


@router.post("/{analysis}/notas/modelos")
def apply_models(analysis: UUID, payload: ModelsIn, session: Session, request: Request):
    """Monta notas a partir dos modelos escolhidos (sem IA). A versão anterior das notas fica no histórico."""
    balance.writing(request, session)
    item = ready(session, analysis, load(session, analysis))
    created = notes_from_models(list(dict.fromkeys(payload.models)))
    notes = created if payload.mode == "substituir" else [*(item.get("notes") or []), *created]
    return replace_notes(session, analysis, item, notes, payload.revision)


@router.post("/{analysis}/notas/anterior")
def carry_forward(analysis: UUID, payload: CarryIn, session: Session, request: Request):
    """Parte das notas do exercício anterior: os campos vinculados passam a mostrar os valores deste exercício."""
    balance.writing(request, session)
    item = load(session, analysis)
    previous = balance.call("SELECT naap_auth.balance_previous(%s, %s)", session.digest, analysis)
    if not previous or not previous.get("notes"):
        raise HTTPException(404, "Não há notas do exercício anterior deste cliente nas suas análises.")
    item = ready(session, analysis, item)
    notes = [{"title": str(note.get("title", ""))[:200], "text": str(note.get("text", ""))[:30000]}
             for note in previous["notes"] if isinstance(note, dict)]
    return replace_notes(session, analysis, item, notes, payload.revision)


@router.get("/{analysis}/notas/versoes")
def versions(analysis: UUID, session: Session):
    balance.member(session)
    return balance.call("SELECT naap_auth.balance_note_versions(%s, %s)", session.digest, analysis)


@router.get("/{analysis}/notas/versoes/{version}")
def version(analysis: UUID, version: UUID, session: Session):
    balance.member(session)
    return balance.call("SELECT naap_auth.balance_note_version(%s, %s, %s)", session.digest, analysis, version)


@router.get("/{analysis}/notas.docx")
def download_docx(analysis: UUID, session: Session):
    balance.member(session)
    item = load(session, analysis)
    if item["status"] != "concluida" or not item.get("notes"):
        raise HTTPException(409, "Ainda não há notas para exportar.")
    content = export_docx(item, render(Context(item), item["notes"]))
    name = f"notas-explicativas-{slug(item['client'])}-{item['year']}.docx"
    return Response(content, media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                    headers={"Content-Disposition": f'attachment; filename="{name}"', "Cache-Control": "no-store"})
