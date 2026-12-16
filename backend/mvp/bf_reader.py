"""Leitura do Balanço Financeiro (Anexo 13 - MCASP) a partir do PDF gerado pelo sistema contábil, sem IA.

O quadro tem duas colunas (ingressos à esquerda, dispêndios à direita), cada uma com especificação, nota, exercício
atual e exercício anterior. A leitura usa a posição de cada trecho de texto na página: o recuo da especificação dá o
nível da linha, os valores são ligados à especificação mais próxima na mesma altura e as linhas quebradas são juntadas.
Depois as somas são conferidas (total, receita por fonte, extraorçamentários, saldos), para apontar o que não fecha.
Relatório em Word chega aqui já convertido para PDF (notes.as_pdf); a tabela pode seguir em páginas sem cabeçalho.
"""
import io
import re
import unicodedata

from pypdf import PdfReader

AMOUNT = re.compile(r"^\(?-?[\d.]+,\d{2}\)?$")
NOTE_NUMBER = re.compile(r"^\d{1,2}$")

# Linhas que as notas usam: (lado, caminho de rótulos normalizados) -> chave.
KEYS = {
    "receita_orcamentaria": ("I", ("RECEITA ORCAMENTARIA",)),
    "receita_nao_vinculada": ("I", ("RECEITA ORCAMENTARIA", "RECURSOS NAO VINCULADOS")),
    "receita_vinculada": ("I", ("RECEITA ORCAMENTARIA", "RECURSOS VINCULADOS (EXCETO AO RPPS)")),
    "receita_rpps": ("I", ("RECEITA ORCAMENTARIA", "RECURSOS VINCULADOS AO RPPS")),
    "transferencias_recebidas": ("I", ("TRANSFERENCIAS FINANCEIRAS RECEBIDAS",)),
    "outras_movimentacoes_recebidas": ("I", ("OUTRAS MOVIMENTACOES FINANCEIRAS RECEBIDAS",)),
    "recebimentos_extra": ("I", ("RECEBIMENTOS EXTRA-ORCAMENTARIOS",)),
    "inscricao_rp": ("I", ("RECEBIMENTOS EXTRA-ORCAMENTARIOS", "INSCRICAO DE RESTOS A PAGAR")),
    "depositos_recebidos": ("I", ("RECEBIMENTOS EXTRA-ORCAMENTARIOS", "DEPOSITOS RESTITUIVEIS E VALORES VINCULADOS")),
    "outros_recebimentos": ("I", ("RECEBIMENTOS EXTRA-ORCAMENTARIOS", "OUTROS RECEBIMENTOS EXTRAORCAMENTARIOS")),
    "saldo_anterior": ("I", ("SALDOS DO EXERC. ANTERIOR",)),
    "saldo_anterior_caixa": ("I", ("SALDOS DO EXERC. ANTERIOR", "CAIXA E EQUIVALENTE DE CAIXA (EXCETO RPPS)")),
    "saldo_anterior_rpps": ("I", ("SALDOS DO EXERC. ANTERIOR", "CAIXA E EQUIVALENTE DE CAIXA (RPPS)")),
    "total_ingressos": ("I", ("TOTAL",)),
    "despesa_orcamentaria": ("D", ("DESPESA ORCAMENTARIA",)),
    "despesa_nao_vinculada": ("D", ("DESPESA ORCAMENTARIA", "RECURSOS NAO VINCULADOS")),
    "despesa_vinculada": ("D", ("DESPESA ORCAMENTARIA", "RECURSOS VINCULADOS (EXCETO AO RPPS)")),
    "despesa_rpps": ("D", ("DESPESA ORCAMENTARIA", "RECURSOS VINCULADOS AO RPPS")),
    "transferencias_concedidas": ("D", ("TRANSFERENCIAS FINANCEIRAS CONCEDIDAS",)),
    "outras_movimentacoes_concedidas": ("D", ("OUTRAS MOVIMENTACOES FINANCEIRAS CONCEDIDAS",)),
    "pagamentos_extra": ("D", ("PAGAMENTOS EXTRA-ORCAMENTARIOS",)),
    "pagamento_rp": ("D", ("PAGAMENTOS EXTRA-ORCAMENTARIOS", "PAGAMENTOS DE RESTOS A PAGAR")),
    "depositos_pagos": ("D", ("PAGAMENTOS EXTRA-ORCAMENTARIOS", "DEPOSITOS RESTITUIVEIS E VALORES VINCULADOS")),
    "outros_pagamentos": ("D", ("PAGAMENTOS EXTRA-ORCAMENTARIOS", "OUTROS PAGAMENTOS EXTRAORCAMENTARIOS")),
    "saldo_seguinte": ("D", ("SALDOS P/O EXERC. SEGUINTE",)),
    "saldo_seguinte_caixa": ("D", ("SALDOS P/O EXERC. SEGUINTE", "CAIXA E EQUIVALENTE DE CAIXA (EXCETO RPPS)")),
    "saldo_seguinte_rpps": ("D", ("SALDOS P/O EXERC. SEGUINTE", "CAIXA E EQUIVALENTE DE CAIXA (RPPS)")),
    "total_dispendios": ("D", ("TOTAL",)),
}
LABELS = {
    "receita_orcamentaria": "Receita orçamentária",
    "receita_nao_vinculada": "Receita: recursos não vinculados",
    "receita_vinculada": "Receita: recursos vinculados (exceto RPPS)",
    "receita_rpps": "Receita: recursos vinculados ao RPPS",
    "transferencias_recebidas": "Transferências financeiras recebidas",
    "outras_movimentacoes_recebidas": "Outras movimentações financeiras recebidas",
    "recebimentos_extra": "Recebimentos extraorçamentários",
    "inscricao_rp": "Inscrição de restos a pagar",
    "depositos_recebidos": "Depósitos restituíveis e valores vinculados (ingressos)",
    "outros_recebimentos": "Outros recebimentos extraorçamentários",
    "saldo_anterior": "Saldo do exercício anterior",
    "saldo_anterior_caixa": "Saldo anterior: caixa e equivalentes (exceto RPPS)",
    "saldo_anterior_rpps": "Saldo anterior: caixa e equivalentes (RPPS)",
    "total_ingressos": "Total dos ingressos",
    "despesa_orcamentaria": "Despesa orçamentária",
    "despesa_nao_vinculada": "Despesa: recursos não vinculados",
    "despesa_vinculada": "Despesa: recursos vinculados (exceto RPPS)",
    "despesa_rpps": "Despesa: recursos vinculados ao RPPS",
    "transferencias_concedidas": "Transferências financeiras concedidas",
    "outras_movimentacoes_concedidas": "Outras movimentações financeiras concedidas",
    "pagamentos_extra": "Pagamentos extraorçamentários",
    "pagamento_rp": "Pagamentos de restos a pagar",
    "depositos_pagos": "Depósitos restituíveis e valores vinculados (dispêndios)",
    "outros_pagamentos": "Outros pagamentos extraorçamentários",
    "saldo_seguinte": "Saldo para o exercício seguinte",
    "saldo_seguinte_caixa": "Saldo seguinte: caixa e equivalentes (exceto RPPS)",
    "saldo_seguinte_rpps": "Saldo seguinte: caixa e equivalentes (RPPS)",
    "total_dispendios": "Total dos dispêndios",
}


class NotBalance(ValueError):
    """O PDF não parece um Balanço Financeiro (Anexo 13) legível."""


def norm(text: str) -> str:
    text = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode()
    return re.sub(r"\s+", " ", text).strip().upper()


def amount(text: str) -> float:
    text = text.strip()
    negative = text.startswith("(") or text.startswith("-")
    value = float(text.strip("()-").replace(".", "").replace(",", "."))
    return -value if negative else value


def _fragments(page) -> list[tuple[float, float, str]]:
    """(altura de cima para baixo, x, texto) de cada trecho da página."""
    found = []

    def visit(text, cm, tm, _font, _size):
        if text and text.strip():
            x = cm[0] * tm[4] + cm[2] * tm[5] + cm[4]
            y = cm[1] * tm[4] + cm[3] * tm[5] + cm[5]
            found.append((round(-y, 1), round(x, 1), text.replace("\n", " ").strip()))

    page.extract_text(visitor_text=visit)
    return sorted(found)


def _layout(fragments) -> dict | None:
    """Colunas do quadro (cabeçalho ESPECIFICAÇÃO / Nota / Exercício Atual / Exercício Anterior, dos dois lados)."""
    headers = [(y, x) for y, x, text in fragments if norm(text) == "ESPECIFICACAO"]
    atual = sorted(x for _y, x, text in fragments if norm(text) == "EXERCICIO ATUAL")
    anterior = sorted(x for _y, x, text in fragments if norm(text) == "EXERCICIO ANTERIOR")
    notes = sorted(x for _y, x, text in fragments if norm(text) == "NOTA")
    if len(headers) < 2 or len(atual) < 2 or len(anterior) < 2 or len(notes) < 2:
        return None
    return {"header_y": max(y for y, _x in headers), "split": sorted(x for _y, x in headers)[1] - 2,
            "atual": atual, "anterior": anterior, "notes": notes}


def _continues(fragments, layout: dict) -> bool:
    """Página sem cabeçalho que segue o quadro da anterior (tabela do Word/Excel quebrada entre páginas):
    os valores caem exatamente nas colunas de valores dos dois lados."""
    columns = layout["atual"] + layout["anterior"]
    numbers = [x for _y, x, text in fragments if AMOUNT.match(text)]
    return bool(numbers) and all(any(abs(x - column) < 30 for column in columns) for x in numbers)


def _page_rows(fragments, layout: dict, continuation: bool = False):
    """Linhas do quadro de uma página: [(lado, y, x, rótulo, atual, anterior)]."""
    header_y = fragments[0][0] - 2 if continuation else layout["header_y"]
    split, atual, anterior, notes = layout["split"], layout["atual"], layout["anterior"], layout["notes"]
    footer = _footer_top(fragments, header_y)
    labels, amounts = [], []
    for y, x, text in fragments:
        if y <= header_y + 1 or y >= footer:
            continue
        side = "D" if x >= split else "I"
        index = 1 if side == "D" else 0
        if AMOUNT.match(text):
            column = "anterior" if x >= anterior[index] - 4 else "atual"
            amounts.append((side, y, column, amount(text)))
        elif NOTE_NUMBER.match(text) and abs(x - notes[index]) < 40:
            continue
        elif x < notes[index] - 2:
            labels.append([side, y, x, text, None, None])
    for side, y, column, value in amounts:
        near = [label for label in labels if label[0] == side and abs(label[1] - y) <= 6.5]
        if not near:
            continue
        label = min(near, key=lambda item: abs(item[1] - y))
        label[4 if column == "atual" else 5] = value
    # Linha quebrada: o pedaço sem valores logo abaixo, no mesmo recuo, completa o rótulo de cima.
    rows = []
    for label in sorted(labels, key=lambda item: (item[0], item[1])):
        previous = rows[-1] if rows and rows[-1][0] == label[0] else None
        if (label[4] is None and label[5] is None and previous and abs(previous[2] - label[2]) < 1.5
                and 0 < label[1] - previous[1] <= 11):
            previous[3] = _join(previous[3], label[3])
            previous[1] = label[1]  # rótulo em 3 ou mais linhas
            continue
        if (previous and previous[4] is None and previous[5] is None and abs(previous[2] - label[2]) < 1.5
                and 0 < label[1] - previous[1] <= 11 and label[4] is not None):
            previous[3] = _join(previous[3], label[3])
            previous[4], previous[5], previous[1] = label[4], label[5], label[1]
            continue
        rows.append(label)
    return rows


def _compact(path) -> tuple:
    """Caminho sem espaços: a tabela do Word pode quebrar uma palavra no meio ("EXTRAORÇAMENTÁRIO S")."""
    return tuple(part.replace(" ", "") for part in path)


def _join(first: str, second: str) -> str:
    """Junta rótulo quebrado em linhas; "EXTRA-" + "ORÇAMENTÁRIOS" sem espaço."""
    return f"{first}{second}" if first.endswith("-") else f"{first} {second}"


def _footer_top(fragments, header_y: float) -> float:
    """Assinaturas no rodapé (nome, cargo, CPF/CRC): tudo abaixo do primeiro nome em caixa alta sem valores."""
    bottom = max(y for y, _x, _t in fragments)
    for y, _x, text in fragments:
        clean = norm(text)
        if y > header_y + 1 and (clean in ("PREFEITO", "PREFEITA", "CONTADOR", "CONTADORA") or clean.startswith("CRC")):
            return y - 30
    return bottom + 1


def _signatures(fragments) -> dict:
    roles = {"PREFEITO": "Prefeito", "PREFEITA": "Prefeita", "PRESIDENTE": "Presidente", "SECRETARIO": "Secretário",
             "SECRETARIA": "Secretária", "GESTOR": "Gestor", "GESTORA": "Gestora", "DIRETOR": "Diretor",
             "DIRETORA": "Diretora", "CONTADOR": "Contador", "CONTADORA": "Contadora"}
    found = {}
    for y, x, text in fragments:
        clean = norm(text)
        if clean not in roles:
            continue
        above = [item for item in fragments if 4 < y - item[0] < 20 and abs(item[1] - x) < 160
                 and not AMOUNT.match(item[2])]
        name = min(above, key=lambda item: y - item[0])[2].strip() if above else ""
        below = [item for item in fragments if 4 < item[0] - y < 20 and abs(item[1] - x) < 160]
        document = min(below, key=lambda item: item[0] - y)[2].strip() if below else ""
        key = "contador" if clean.startswith("CONTADOR") else "gestor"
        found.setdefault(key, {"nome": person_name(name), "cargo": roles[clean],
                               "documento": document})
    crc = found.get("contador", {}).get("documento", "")
    if crc:
        found["contador"]["crc"] = re.sub(r"^CRC\s*N[ºO°]?\s*", "", crc, flags=re.IGNORECASE).strip()
    return found


PARTICLES = {"da", "de", "do", "das", "dos", "e"}


def person_name(name: str) -> str:
    """JOSELITO GOMES DA SILVA -> Joselito Gomes da Silva (só quando veio todo em maiúsculas)."""
    if not name.isupper():
        return name
    words = name.title().split()
    return " ".join(word.lower() if index and word.lower() in PARTICLES else word for index, word in enumerate(words))


def read(content: bytes) -> dict:
    """Valores do Balanço Financeiro, cabeçalho, assinaturas e conferências das somas."""
    try:
        reader = PdfReader(io.BytesIO(content))
        pages = list(reader.pages)
    except Exception as exc:  # pypdf levanta vários tipos para PDF corrompido
        raise NotBalance("Não foi possível abrir o relatório.") from exc
    if not pages:
        raise NotBalance("O relatório está vazio.")
    rows, header, signatures = [], {}, {}
    layout, previous_page = None, False
    for page in pages[:40]:
        fragments = _fragments(page)
        if not fragments:
            previous_page = False
            continue
        text = " ".join(norm(item[2]) for item in fragments[:25])
        found = _layout(fragments) if "BALANCO FINANCEIRO" in text else None
        if found is None:
            closed = {row[0] for row in rows if norm(row[3]) == "TOTAL"} == {"I", "D"}
            if previous_page and layout and not closed and _continues(fragments, layout):
                rows.extend(_page_rows(fragments, layout, continuation=True))
                continue
            previous_page = False
            continue  # páginas de nota explicativa no mesmo PDF
        layout, previous_page = found, True
        if not header:
            header = _header(fragments)
            signatures = _signatures(fragments)
        rows.extend(_page_rows(fragments, layout))
    if not rows:
        raise NotBalance("Não encontrei o quadro do Balanço Financeiro (Anexo 13) neste arquivo. Envie o demonstrativo "
                         "gerado pelo sistema contábil (PDF com texto ou Word, não digitalizado).")
    lines = _tree(rows)
    values = {}
    for key, (side, path) in KEYS.items():
        wanted = _compact(path)
        for line in lines:
            if line["side"] == side and _compact(line["path"]) == wanted:
                values[key] = {"atual": line["atual"], "anterior": line["anterior"]}
                break
    if "receita_orcamentaria" not in values or "despesa_orcamentaria" not in values:
        raise NotBalance("O quadro foi encontrado, mas não consegui ler a receita e a despesa orçamentárias.")
    return {"header": header, "signatures": signatures, "values": values,
            "lines": [{key: line[key] for key in ("side", "level", "label", "atual", "anterior")} for line in lines],
            "checks": checks(values, lines)}


def _header(fragments) -> dict:
    top = [item for item in fragments if item[0] < fragments[0][0] + 80]
    entity = ""
    year = None
    scope = ""
    for _y, _x, text in top:
        clean = norm(text)
        if not entity and ("MUNICIPIO" in clean or "PREFEITURA" in clean or "CAMARA" in clean or "FUNDO" in clean
                           or "INSTITUTO" in clean or "SECRETARIA" in clean) and "ANEXO" not in clean:
            entity = text.strip()
        match = re.search(r"(20\d{2})", clean)
        if clean.startswith("EXERCICIO") and match:
            year = int(match.group(1))
        if clean in ("CONSOLIDADO", "CONSOLIDADA"):
            scope = "consolidado"
    if year is None:
        joined = " ".join(norm(item[2]) for item in top)
        match = re.search(r"EXERCICIO DE\s*(20\d{2})", joined)
        year = int(match.group(1)) if match else None
    return {"entidade": entity, "exercicio": year, "consolidado": scope == "consolidado"}


def _tree(rows) -> list[dict]:
    """Nível de cada linha pelo recuo (por lado) e caminho de rótulos até a raiz."""
    result = []
    for side in ("I", "D"):
        mine = [row for row in rows if row[0] == side]
        indents = sorted({round(row[2]) for row in mine})
        levels = []
        for indent in indents:
            if not levels or indent - levels[-1] > 3:
                levels.append(indent)
        stack: list[str] = []
        for row in mine:
            level = max(index for index, start in enumerate(levels) if round(row[2]) >= start - 3)
            label = norm(row[3])
            stack = stack[:level] + [label]
            if label == "TOTAL":
                stack = ["TOTAL"]
                level = 0
            result.append({"side": side, "level": level, "label": row[3].strip(), "path": list(stack),
                           "atual": row[4], "anterior": row[5]})
    return result


def _children(lines, side: str, path: tuple, column: str) -> float | None:
    found = [line[column] for line in lines if line["side"] == side and len(line["path"]) == len(path) + 1
             and tuple(line["path"][:len(path)]) == path and line[column] is not None]
    return round(sum(found), 2) if found else None


def checks(values: dict, lines: list[dict]) -> list[dict]:
    """Somas do quadro. status ok, divergente ou nao_verificado; diferença em reais."""
    result = []

    def get(key, column):
        return (values.get(key) or {}).get(column)

    def add(title, left, right, column):
        if left is None or right is None:
            result.append({"title": title, "column": column, "status": "nao_verificado", "difference": None})
            return
        difference = round(left - right, 2)
        result.append({"title": title, "column": column, "status": "ok" if abs(difference) < 0.005 else "divergente",
                       "difference": difference})

    for column in ("atual", "anterior"):
        add("Total dos ingressos = total dos dispêndios", get("total_ingressos", column),
            get("total_dispendios", column), column)
        parts = [get(key, column) for key in ("receita_orcamentaria", "transferencias_recebidas",
                                              "outras_movimentacoes_recebidas", "recebimentos_extra", "saldo_anterior")]
        add("Soma dos ingressos = total", sum(parts) if None not in parts else None, get("total_ingressos", column),
            column)
        parts = [get(key, column) for key in ("despesa_orcamentaria", "transferencias_concedidas",
                                              "outras_movimentacoes_concedidas", "pagamentos_extra", "saldo_seguinte")]
        add("Soma dos dispêndios = total", sum(parts) if None not in parts else None, get("total_dispendios", column),
            column)
        add("Receita orçamentária = soma por fonte", get("receita_orcamentaria", column),
            _children(lines, "I", ("RECEITA ORCAMENTARIA",), column), column)
        add("Despesa orçamentária = soma por fonte", get("despesa_orcamentaria", column),
            _children(lines, "D", ("DESPESA ORCAMENTARIA",), column), column)
        add("Recebimentos extraorçamentários = soma das linhas", get("recebimentos_extra", column),
            _children(lines, "I", ("RECEBIMENTOS EXTRA-ORCAMENTARIOS",), column), column)
        add("Pagamentos extraorçamentários = soma das linhas", get("pagamentos_extra", column),
            _children(lines, "D", ("PAGAMENTOS EXTRA-ORCAMENTARIOS",), column), column)
        add("Transferências recebidas = concedidas (consolidado)", get("transferencias_recebidas", column),
            get("transferencias_concedidas", column), column)
    add("Saldo anterior (atual) = saldo seguinte do ano anterior", get("saldo_anterior", "atual"),
        get("saldo_seguinte", "anterior"), "atual")
    return result
