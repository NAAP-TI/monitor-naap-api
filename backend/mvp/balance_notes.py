"""Motor das notas explicativas (ferramenta Notas explicativas, /notas): modelos, campos vinculados e exportação.

Sem IA: o contador escolhe modelos de notas do setor público (NBC TSP, MCASP, Lei 4.320/64 e o CTSP 02). O texto traz
campos vinculados aos valores dos demonstrativos ({{bp.caixa_equivalentes}}, {{ind.liquidez_corrente}},
{{frase.resultado_orcamentario}}), à ficha qualitativa da entidade ({{info.lei_criacao}}) e quadros comparativos
([[tabela:bp_ativo]]). Os campos são resolvidos na prévia e na exportação: corrigir um valor ou a ficha atualiza todas
as notas sem reescrever nada. Os valores vêm da Análise de balanços do mesmo cliente, quando existe, ou são digitados.

Valores ausentes nunca são estimados: viram [COMPLETAR: ...] para o contador preencher.
"""
import re
import unicodedata
from datetime import date

from . import balance_rules, docx_writer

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


FORMAT = {"money": money, "pct": percent, "ratio": ratio, "number": ratio}


def fmt(value, kind: str) -> str:
    if value is None:
        return "—"
    return FORMAT.get(kind, str)(value) if kind in FORMAT else str(value)


def variation(current, previous):
    if current is None or previous is None or previous == 0:
        return None
    return (current - previous) / abs(previous)


# ---------- Ficha da entidade (informações qualitativas) ----------

# (chave, rótulo, dica, tipo). tipo: False = linha, True = texto longo (vira frase), "lista" = um item por linha.
# Preenchida uma vez e levada para o exercício seguinte.
PROFILE: list[tuple[str, str, str, bool | str]] = [
    ("nome_oficial", "Nome do órgão ou entidade", "Como aparece nas notas. Ex.: Município de Gravatá - PE.", False),
    ("municipio", "Município", "Só o nome. Ex.: Gravatá.", False),
    ("uf", "UF", "Ex.: PE.", False),
    ("cnpj", "CNPJ", "Só quando o cliente é o município (sem CNPJ no cadastro). Ex.: 11.049.830/0001-20.", False),
    ("natureza_juridica", "Natureza jurídica", "Ex.: órgão da administração direta do Município, autarquia, fundação, fundo.", False),
    ("lei_criacao", "Lei de criação", "Ex.: Lei Municipal nº 1.234/1990.", False),
    ("endereco", "Endereço da sede", "Ex.: Rua Cleto Campelo, nº 268, Centro, CEP: 55.641-000.", False),
    ("gestor_nome", "Gestor(a): nome", "Lido das assinaturas do demonstrativo, quando houver.", False),
    ("gestor_cargo", "Gestor(a): cargo", "Ex.: Prefeito.", False),
    ("gestor_periodo", "Gestor(a): período de gestão", "Ex.: 01/01/2025 a 31/12/2028.", False),
    ("contador_nome", "Contador(a): nome", "Lido das assinaturas do demonstrativo, quando houver.", False),
    ("contador_crc", "Contador(a): CRC", "Ex.: 021186/O-2.", False),
    ("contador_email", "Contador(a): e-mail", "", False),
    ("consolidacao_legislativo", "Consolidação: Poder Legislativo", "Um órgão por linha.", "lista"),
    ("consolidacao_executivo", "Consolidação: Poder Executivo", "Um órgão ou fundo por linha.", "lista"),
    ("finalidade", "Finalidade e principais atividades", "Missão e serviços prestados à população.", True),
    ("fontes_recursos", "Principais fontes de financiamento", "Ex.: tributos próprios, FPM, ICMS, FUNDEB, SUS, convênios.", True),
    ("abrangencia", "Órgãos e entidades abrangidos", "Ex.: somente a própria entidade, ou as entidades consolidadas.", True),
    ("autoridade_aprovacao", "Quem autoriza a emissão", "Cargo da autoridade que aprova as demonstrações.", False),
    ("data_aprovacao", "Data de autorização para emissão", "Ex.: 28 de fevereiro de 2026.", False),
    ("responsavel_tecnico", "Contador responsável", "Nome e CRC.", False),
    ("sistema_contabil", "Sistema contábil", "Sistema de onde saem os demonstrativos.", False),
    ("loa", "Lei Orçamentária Anual", "Ex.: Lei Municipal nº 2.345/2024.", False),
    ("conformidade", "Exigências das NBC TSP não atendidas",
     "Escreva “Nenhuma” se as demonstrações atendem integralmente às NBC TSP; senão, liste o que não foi atendido e por quê.", True),
    ("dmpl", "Demonstração das Mutações do PL", "Escreva “sim” se a DMPL foi elaborada.", False),
    ("metodo_depreciacao", "Método de depreciação", "Ex.: linear.", False),
    ("vida_util", "Base da vida útil e do valor residual", "Ato normativo ou tabela adotada.", True),
    ("infraestrutura", "Bens de infraestrutura e de uso comum", "Se já são reconhecidos no ativo e desde quando.", True),
    ("perdas_creditos", "Critério do ajuste para perdas de créditos", "Ex.: média de recebimento da dívida ativa nos últimos 5 anos.", True),
    ("rpps", "RPPS e avaliação atuarial", "Data-base, responsável, premissas e plano de amortização; ou “A entidade não possui RPPS”.", True),
    ("contingencias", "Passivos e ativos contingentes", "Processos com perda possível, valores e fase; ou “Não há passivos ou ativos contingentes relevantes”.", True),
    ("partes_relacionadas", "Partes relacionadas", "Transações relevantes; ou “Não houve transações relevantes fora das condições normais”.", True),
    ("eventos_subsequentes", "Eventos subsequentes", "Fatos após o encerramento; ou “Não ocorreram eventos subsequentes que exigissem ajuste ou divulgação”.", True),
]
PROFILE_KEYS = {key for key, *_ in PROFILE}


def clean_profile(raw) -> dict:
    raw = raw if isinstance(raw, dict) else {}
    return {key: str(raw.get(key) or "").replace("\x00", "").strip()[:4000] for key in PROFILE_KEYS
            if str(raw.get(key) or "").strip()}


# ---------- Contexto: todos os campos de uma entidade e exercício ----------

class Context:
    """Valores, indicadores, ficha da entidade e frases prontas. Cada campo tem rótulo, valor e texto.

    values segue o formato de extraction da análise: {"valores": {...}, "anteriores": {...}}.
    """

    def __init__(self, *, year: int, client: str, cnpj: str | None, values: dict | None, profile: dict | None = None,
                 sources: dict | None = None):
        values = values or {}
        self.year = int(year or date.today().year - 1)
        self.client = str(client or "")
        self.cnpj = cnpj
        self.values, self.previous = with_previous(balance_rules.clean_values(values.get("valores")),
                                                   previous_of(values))
        self.values, indicators, _checks = balance_rules.evaluate(self.values)
        self.indicators = {item["key"]: item for item in indicators}
        self.profile = clean_profile(profile)
        self.sources = sources if isinstance(sources, dict) else {}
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
        cnpj = self.cnpj or (re.sub(r"\D", "", self.profile.get("cnpj", "")) or None)
        self.add("cnpj", "Entidade", "CNPJ", cnpj, "text", _cnpj(cnpj) if cnpj else None)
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
        for key, label, _hint, long in PROFILE:
            text = self.profile.get(key) or None
            if text and long is True and text[-1] not in ".!?:;)\"”":
                text += "."  # texto longo entra como frase completa no meio da nota
            self.add(f"info.{key}", "Ficha da entidade", label, text, "text")
        self._build_sources()
        for key, item in self.indicators.items():
            self.add(f"ind.{key}", "Indicadores", item.get("name", key), item.get("value"), item.get("kind", "ratio"))
        for key, (label, builder) in PHRASES.items():
            text = builder(self)
            self.add(f"frase.{key}", "Frases prontas", label, text, "text", text)

    def _build_sources(self):
        """Balanço Financeiro lido do PDF (bfa.*) e dados informados à mão (dado.*), usados pelos modelos do time."""
        y, p = self.year, self.year - 1
        bf = (self.sources.get("bf") or {}).get("values") or {}
        group = "Balanço Financeiro (PDF)"
        for key, label in bf_labels().items():
            item = bf.get(key) or {}
            now, before = item.get("atual"), item.get("anterior")
            self.add(f"bfa.{key}", group, f"{label} ({y})", now, "money")
            self.add(f"bfa.{key}.anterior", group, f"{label} ({p})", before, "money")
            self.add(f"bfa.{key}.numero", group, f"{label} ({y}, sem R$)", now, "number")
            self.add(f"bfa.{key}.anterior.numero", group, f"{label} ({p}, sem R$)", before, "number")
        start = (bf.get("saldo_anterior") or {}).get("atual")
        end = (bf.get("saldo_seguinte") or {}).get("atual")
        change = round(end - start, 2) if start is not None and end is not None else None
        self.add("bfa.variacao_saldo", group, f"Variação do saldo disponível {p}→{y} (sem sinal)",
                 abs(change) if change is not None else None, "money")
        self.add("bfa.variacao_saldo.sentido", group, "Sentido da variação do saldo (positiva/negativa)", change, "text",
                 None if change is None else "positiva" if change > 0 else "negativa" if change < 0 else "nula")
        data = clean_data(self.sources.get("dados"))
        if any(key in data for key in FUNDEB_PARTS):
            for key in FUNDEB_PARTS:
                data.setdefault(key, 0.0)  # informou parte das deduções: as linhas vazias são zero
            data.setdefault("fundeb_total", round(sum(data[key] for key in FUNDEB_PARTS), 2))
        for key in ZERO_WHEN_EMPTY:
            data.setdefault(key, 0.0)
        for key, label in DATA:
            self.add(f"dado.{key}", "Dados informados", label, data.get(key), "money")
            self.add(f"dado.{key}.numero", "Dados informados", f"{label} (sem R$)", data.get(key), "number")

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


# Dados que não estão nos demonstrativos e o contador informa a cada exercício (os modelos do time pedem).
FUNDEB_PARTS = ("fundeb_fpm", "fundeb_itr", "fundeb_icms_desoneracao", "fundeb_icms", "fundeb_ipi", "fundeb_ipva")
DATA: list[tuple[str, str]] = [
    ("fundeb_fpm", "Dedução para o FUNDEB: FPM"),
    ("fundeb_itr", "Dedução para o FUNDEB: ITR"),
    ("fundeb_icms_desoneracao", "Dedução para o FUNDEB: ICMS Desoneração"),
    ("fundeb_icms", "Dedução para o FUNDEB: ICMS"),
    ("fundeb_ipi", "Dedução para o FUNDEB: IPI"),
    ("fundeb_ipva", "Dedução para o FUNDEB: IPVA"),
    ("fundeb_total", "Deduções para o FUNDEB: total (soma das linhas, se vazio)"),
    ("caixa_indisponivel_anterior", "Caixa não disponível para uso imediato: saldo anterior"),
    ("caixa_indisponivel_atual", "Caixa não disponível para uso imediato: saldo atual"),
    ("sem_caixa_anterior", "Investimento e financiamento sem uso de caixa: saldo anterior"),
    ("sem_caixa_atual", "Investimento e financiamento sem uso de caixa: saldo atual"),
]
DATA_KEYS = {key for key, _label in DATA}
# Sem informação, estes saldos são zero (é o caso mais comum); os do FUNDEB ficam a completar.
ZERO_WHEN_EMPTY = ("caixa_indisponivel_anterior", "caixa_indisponivel_atual", "sem_caixa_anterior", "sem_caixa_atual")


def clean_data(raw) -> dict:
    result = {}
    for key, value in (raw if isinstance(raw, dict) else {}).items():
        if key in DATA_KEYS and isinstance(value, (int, float)) and not isinstance(value, bool) and abs(value) < 1e15:
            result[key] = round(float(value), 2)
    return result


def bf_labels() -> dict:
    from . import bf_reader  # importa pypdf só quando precisa
    return bf_reader.LABELS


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


def phrase_conformity(ctx: Context):
    exceptions = ctx.profile.get("conformidade", "")
    if not exceptions:
        return None
    base = (f"As demonstrações contábeis do exercício de {ctx.year} foram elaboradas de acordo com as Normas Brasileiras "
            f"de Contabilidade Aplicadas ao Setor Público (NBC TSP), com o Manual de Contabilidade Aplicada ao Setor "
            f"Público (MCASP) editado pela Secretaria do Tesouro Nacional, com a Lei nº 4.320/1964 e com a Lei "
            f"Complementar nº 101/2000 (LRF)")
    if re.fullmatch(r"(nenhuma|nenhum|n[aã]o h[aá].*|-+)\.?", exceptions.strip().lower()):
        return base + ", e estão em conformidade com as NBC TSP."
    # NBC TSP 11, item 28: sem conformidade integral, não se declara conformidade; informam-se as exigências.
    return base + f", com exceção das seguintes exigências das NBC TSP, não atendidas: {exceptions.rstrip('.')}."


def phrase_statements(ctx: Context):
    dmpl = ctx.profile.get("dmpl", "").strip().lower()
    items = ["o Balanço Orçamentário", "o Balanço Financeiro", "o Balanço Patrimonial",
             "a Demonstração das Variações Patrimoniais", "a Demonstração dos Fluxos de Caixa"]
    if dmpl.startswith("s"):
        items.append("a Demonstração das Mutações do Patrimônio Líquido")
    elif not dmpl:
        return None
    return (f"O conjunto compreende {', '.join(items[:-1])} e {items[-1]}, além destas notas explicativas, com valores "
            f"comparativos de {ctx.year - 1}.")


PHRASES = {
    "conformidade": ("Declaração de conformidade (frase)", phrase_conformity),
    "demonstracoes": ("Demonstrações apresentadas (frase)", phrase_statements),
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
     "text": """{{entidade}}, inscrita no CNPJ {{cnpj}}, é {{info.natureza_juridica}}, criada pela {{info.lei_criacao}}, com sede em {{info.endereco}}.

A entidade tem por finalidade {{info.finalidade}} Suas atividades são financiadas principalmente por {{info.fontes_recursos}}

As demonstrações contábeis abrangem {{info.abrangencia}} Sua emissão foi autorizada por {{info.autoridade_aprovacao}} em {{info.data_aprovacao}}."""},
    {"key": "base_preparacao", "group": "Gerais", "title": "Base de preparação e declaração de conformidade",
     "when": _always,
     "hint": "Declaração de conformidade explícita (NBC TSP 11), normas aplicadas e moeda de apresentação.",
     "text": """{{frase.conformidade}}

{{frase.demonstracoes}}

Os valores estão expressos em reais (R$), moeda funcional da entidade, e foram extraídos do sistema {{info.sistema_contabil}}. A base de mensuração é o custo histórico, exceto quando indicado de outra forma na nota do respectivo item. Responsável técnico: {{info.responsavel_tecnico}}."""},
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
     "text": """Política contábil: os créditos tributários e não tributários são reconhecidos pelo regime de competência, quando há o fato gerador e a mensuração confiável, e apresentados líquidos do ajuste para perdas estimadas. Critério do ajuste: {{info.perdas_creditos}}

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
     "text": """Política contábil: o imobilizado é reconhecido pelo custo de aquisição, construção ou produção, deduzido da depreciação acumulada e das perdas por redução ao valor recuperável (NBC TSP 07). A depreciação é calculada pelo método {{info.metodo_depreciacao}}, com vida útil e valor residual definidos conforme {{info.vida_util}} Bens de infraestrutura e de uso comum: {{info.infraestrutura}}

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

{{info.rpps}}

[COMPLETAR: demais provisões relevantes (riscos trabalhistas, cíveis), se houver]"""},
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
     "text": """O orçamento do exercício de {{exercicio}} foi aprovado pela {{info.loa}}, que estimou a receita e fixou a despesa em {{bo.receita_prevista_inicial}}. Ao longo do exercício foram abertos créditos adicionais que elevaram a dotação para {{bo.dotacao_atualizada}}.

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

{{info.contingencias}}"""},
    {"key": "partes_relacionadas", "group": "Outras divulgações", "title": "Partes relacionadas", "when": _never,
     "hint": "Transações com pessoal-chave e entidades relacionadas, quando relevantes (NBC TSP 22).",
     "text": """{{info.partes_relacionadas}}"""},
    {"key": "eventos_subsequentes", "group": "Outras divulgações", "title": "Eventos subsequentes", "when": _always,
     "hint": "Fatos entre o encerramento e a autorização para emissão (NBC TSP 25).",
     "text": """Foram avaliados os eventos ocorridos entre {{data_encerramento}} e {{info.data_aprovacao}}, data de autorização para emissão destas demonstrações. {{info.eventos_subsequentes}}"""},
]
MODEL_BY_KEY = {model["key"]: model for model in MODELS}


def model_catalog(ctx: Context) -> list[dict]:
    return [{"key": model["key"], "group": model["group"], "title": model["title"], "hint": model["hint"],
             "suggested": model["when"](ctx)} for model in MODELS]


def notes_from_models(keys: list[str]) -> list[dict]:
    return [{"title": MODEL_BY_KEY[key]["title"], "text": MODEL_BY_KEY[key]["text"], "model": key} for key in keys]


def table_catalog() -> list[dict]:
    return [{"key": key, "title": title} for key, (title, _kind, _rows) in TABLES.items()]


# ---------- Exportação ----------

def slug(text: str) -> str:
    ascii_text = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", "-", ascii_text.lower()).strip("-")[:60] or "entidade"


def export_docx(client: str, year: int, rendered: list[dict]) -> bytes:
    document = docx_writer.Document()
    document.title("Notas explicativas às demonstrações contábeis")
    document.subtitle(f"{client} · Exercício encerrado em 31 de dezembro de {year}")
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


# ---------- Conferência das notas (aspectos qualitativos) ----------

def _norm(text: str) -> str:
    return unicodedata.normalize("NFKD", str(text)).encode("ascii", "ignore").decode().lower().strip()


def models_present(notes: list[dict]) -> set[str]:
    by_title = {_norm(model["title"]): model["key"] for model in MODELS}
    found = set()
    for note in notes:
        key = note.get("model")
        if key in MODEL_BY_KEY:
            found.add(key)
        elif _norm(note.get("title", "")) in by_title:
            found.add(by_title[_norm(note.get("title", ""))])
    return found


def review(ctx: Context, notes: list[dict], rendered: list[dict]) -> list[dict]:
    """O que falta para as notas cumprirem o papel delas: contexto, conformidade, itens relevantes e comparativos.

    status: ok, atencao (recomendado) ou pendente (precisa resolver antes de publicar).
    """
    items = []
    present = models_present(notes)
    text = _norm(" ".join(note.get("text", "") for note in notes))

    def add(status, title, detail, model=None):
        items.append({"status": status, "title": title, "detail": detail, "model": model})

    if "contexto" in present:
        add("ok", "Contexto operacional", "A entidade, sua finalidade e a abrangência das demonstrações estão descritas.")
    else:
        add("pendente", "Contexto operacional", "Inclua a nota de contexto operacional: ela vem primeiro (CTSP 02).",
            "contexto")
    if "base_preparacao" in present or "conformidade" in text:
        add("ok", "Declaração de conformidade", "As notas declaram a base de preparação e a conformidade com as NBC TSP.")
    else:
        add("pendente", "Declaração de conformidade",
            "A NBC TSP 11 exige declarar de forma explícita se as demonstrações atendem às NBC TSP.", "base_preparacao")
    for model in MODELS:
        if model["group"] in ("Gerais", "Análise", "Outras divulgações") or not model["when"](ctx):
            continue
        if model["key"] not in present:
            add("atencao", f"{model['title']} sem nota",
                "Há saldo nos demonstrativos e nenhuma nota explica o item. Se for material, inclua a nota "
                "(CTSP 02: divulgar o que é relevante, omitir o que não é).", model["key"])
    if "eventos_subsequentes" not in present:
        add("atencao", "Eventos subsequentes", "Informe se houve eventos entre o encerramento e a autorização para emissão.",
            "eventos_subsequentes")
    if "contingencias" not in present:
        add("atencao", "Passivos e ativos contingentes", "Informe processos e incertezas não reconhecidos, ou que não há.",
            "contingencias")
    has_current = any(value is not None for value in ctx.values["patrimonial"].values())
    has_previous = any(value is not None for value in ctx.previous["patrimonial"].values())
    if has_current and not has_previous:
        add("atencao", "Comparativo com o exercício anterior",
            f"Sem valores de {ctx.year - 1}: os quadros saem sem a coluna comparativa (NBC TSP 11). "
            f"Informe-os em Valores.")
    elif has_current:
        add("ok", "Comparativo com o exercício anterior", f"Os quadros comparam {ctx.year} com {ctx.year - 1}.")
    pending = sum(len(note["missing"]) for note in rendered)
    if pending:
        notes_with = [str(index + 1) for index, note in enumerate(rendered) if note["missing"]]
        add("pendente", f"{pending} {'trecho' if pending == 1 else 'trechos'} a completar",
            f"Notas {', '.join(notes_with)}: preencha a ficha da entidade, os valores ou o texto marcado com [COMPLETAR].")
    elif rendered:
        add("ok", "Trechos a completar", "Nenhum [COMPLETAR] nas notas.")
    return items
