"""Modelos de notas do time (.docx com os campos a preencher grifados).

O time já tem um Word padrão por demonstrativo, com os trechos a preencher grifados (marca-texto). Aqui:
- detect(): acha cada trecho grifado (vários trechos seguidos viram um campo; itens de lista grifados por inteiro
  viram um campo de lista) e guarda o contexto (título acima, texto antes, linha e coluna da tabela);
- suggest(): propõe o conteúdo de cada campo com os campos vinculados das notas ({{bfa.receita_orcamentaria}},
  {{info.municipio}}...). O contador confere e ajusta uma vez por modelo;
- fill(): devolve o .docx com os campos preenchidos, sem o grifo. O que ficou sem valor continua grifado.

Usa só a biblioteca padrão. As declarações de namespace da raiz são preservadas (o Word exige as do mc:Ignorable).
"""
import copy
import io
import re
import unicodedata
import zipfile
import xml.etree.ElementTree as ET

W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
Q = f"{{{W}}}"
XML_SPACE = "{http://www.w3.org/XML/1998/namespace}space"
DOTS = re.compile(r"\.{3,}|…+")
MAX_FIELDS = 300


class InvalidTemplate(ValueError):
    pass


def norm(text: str) -> str:
    text = unicodedata.normalize("NFKD", text or "").encode("ascii", "ignore").decode()
    return re.sub(r"\s+", " ", text).strip().lower()


# ---------- Leitura do .docx ----------

class Document:
    def __init__(self, content: bytes):
        try:
            self.zip = zipfile.ZipFile(io.BytesIO(content))
            raw = self.zip.read("word/document.xml")
        except (zipfile.BadZipFile, KeyError) as exc:
            raise InvalidTemplate("O arquivo não é um documento do Word (.docx).") from exc
        if len(raw) > 20 * 1024 * 1024:
            raise InvalidTemplate("O documento é grande demais.")
        self.content = content
        text = raw.decode("utf-8")
        for prefix, uri in re.findall(r'xmlns:([A-Za-z0-9]+)="([^"]+)"', text[:20000]):
            ET.register_namespace(prefix, uri)
        start = re.search(r"<w:document\b[^>]*>", text)
        if not start:
            raise InvalidTemplate("O documento do Word não tem o corpo esperado.")
        self.root_tag = start.group(0)
        try:
            self.root = ET.fromstring(raw)
        except ET.ParseError as exc:
            raise InvalidTemplate("Não foi possível ler o documento do Word.") from exc
        self.body = self.root.find(f"{Q}body")
        self.parents = {child: parent for parent in self.root.iter() for child in parent}

    def save(self) -> bytes:
        xml = ET.tostring(self.root, encoding="unicode")
        xml = re.sub(r"^<w:document\b[^>]*>", lambda _m: self.root_tag, xml, count=1)
        xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n' + xml
        out = io.BytesIO()
        with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as target:
            for item in self.zip.infolist():
                data = xml.encode("utf-8") if item.filename == "word/document.xml" else self.zip.read(item.filename)
                target.writestr(item, data)
        return out.getvalue()


def run_text(run) -> str:
    parts = []
    for child in run:
        if child.tag == f"{Q}t":
            parts.append(child.text or "")
        elif child.tag == f"{Q}tab":
            parts.append("\t")
        elif child.tag in (f"{Q}br", f"{Q}cr"):
            parts.append("\n")
    return "".join(parts)


def highlighted(run) -> bool:
    props = run.find(f"{Q}rPr")
    if props is None:
        return False
    mark = props.find(f"{Q}highlight")
    if mark is not None and mark.get(f"{Q}val", "") not in ("", "none"):
        return True
    shade = props.find(f"{Q}shd")
    return shade is not None and shade.get(f"{Q}fill", "auto").lower() not in ("auto", "ffffff", "")


def runs_of(paragraph) -> list:
    """Runs de texto do parágrafo, inclusive dentro de hyperlink, inserção revisada e smartTag."""
    found = []
    for child in paragraph:
        if child.tag == f"{Q}r":
            found.append(child)
        elif child.tag in (f"{Q}hyperlink", f"{Q}ins", f"{Q}smartTag", f"{Q}sdtContent", f"{Q}fldSimple"):
            found.extend(runs_of(child))
        elif child.tag == f"{Q}sdt":
            content = child.find(f"{Q}sdtContent")
            if content is not None:
                found.extend(runs_of(content))
    return found


def is_list_item(paragraph) -> bool:
    props = paragraph.find(f"{Q}pPr")
    return props is not None and props.find(f"{Q}numPr") is not None


def paragraph_text(paragraph) -> str:
    return "".join(run_text(run) for run in runs_of(paragraph))


# ---------- Detecção dos campos ----------

def _groups(paragraph):
    """Sequências de runs grifados seguidos: [(runs, texto)]."""
    groups, current = [], []
    for run in runs_of(paragraph):
        text = run_text(run)
        if highlighted(run) and text:
            current.append(run)
        elif text:
            if current:
                groups.append(current)
            current = []
    if current:
        groups.append(current)
    return groups


def _cell_context(doc: Document, paragraph) -> tuple[str, str]:
    """Rótulo da linha (1ª célula) e cabeçalho da coluna (1ª linha), quando o parágrafo está numa tabela."""
    cell = doc.parents.get(paragraph)
    while cell is not None and cell.tag != f"{Q}tc":
        cell = doc.parents.get(cell)
    if cell is None:
        return "", ""
    row = doc.parents.get(cell)
    table = doc.parents.get(row)
    cells = [item for item in row if item.tag == f"{Q}tc"]
    index = cells.index(cell)
    rows = [item for item in table if item.tag == f"{Q}tr"]
    if len(cells) < 2:
        return "", ""
    first = cells[0]
    row_label = "" if first is cell else " ".join(paragraph_text(p) for p in first.iter(f"{Q}p")).strip()
    header = ""
    if rows and rows[0] is not row:
        head_cells = [item for item in rows[0] if item.tag == f"{Q}tc"]
        if index < len(head_cells):
            header = " ".join(paragraph_text(p) for p in head_cells[index].iter(f"{Q}p")).strip()
    return row_label, header


def _table_cells(doc: Document, paragraph) -> int:
    """0 fora de tabela; senão, quantas células tem a linha do parágrafo."""
    node = doc.parents.get(paragraph)
    while node is not None and node.tag != f"{Q}tc":
        node = doc.parents.get(node)
    if node is None:
        return 0
    return sum(1 for item in doc.parents[node] if item.tag == f"{Q}tc")


def detect(content: bytes) -> list[dict]:
    """Campos grifados do modelo, na ordem do documento.

    heading = título da seção (parágrafo fora de tabela terminado em dois-pontos, ex.: "NOTA 4 – ...:") seguido do
    rótulo mais próximo (ex.: "Poder Executivo:" dentro do quadro), para as regras de sugestão.
    """
    doc = Document(content)
    fields, section, label = [], "", ""
    paragraphs = list(doc.body.iter(f"{Q}p"))
    position = {id(p): index for index, p in enumerate(paragraphs)}
    titled = False  # o último parágrafo com texto foi um título de seção
    for paragraph in paragraphs:
        groups = _groups(paragraph)
        text = paragraph_text(paragraph)
        if not groups:
            clean = text.strip()
            cells = _table_cells(doc, paragraph)
            if clean.endswith(":") and cells <= 1:
                if cells == 0 and not titled:
                    section = label = clean
                else:
                    label = clean  # subtítulo logo abaixo do título (no Word, às vezes num quadro de 1 célula)
                titled = cells == 0 and label == section
            elif clean:
                titled = False
            continue
        titled = False
        heading = section if label == section else f"{section} {label}".strip()
        row_label, header = _cell_context(doc, paragraph)
        full = text.strip()
        marked = "".join(run_text(run) for group in groups for run in group).strip()
        for group in groups:
            placeholder = "".join(run_text(run) for run in group)
            first = runs_of(paragraph).index(group[0])
            last = runs_of(paragraph).index(group[-1])
            all_runs = runs_of(paragraph)
            before = "".join(run_text(run) for run in all_runs[:first])
            after = "".join(run_text(run) for run in all_runs[last + 1:])
            whole_item = is_list_item(paragraph) and len(groups) == 1 and marked == full
            fields.append({"heading": heading, "before": before.strip()[-160:], "after": after.strip()[:160],
                           "placeholder": placeholder.strip()[:400], "row": row_label[:160], "column": header[:160],
                           "kind": "lista" if whole_item else "texto", "list_item": is_list_item(paragraph),
                           "in_grid": _table_cells(doc, paragraph) > 1,
                           "last_item": is_list_item(paragraph) and not (
                               position[id(paragraph)] + 1 < len(paragraphs)
                               and is_list_item(paragraphs[position[id(paragraph)] + 1])),
                           "_p": position[id(paragraph)], "_end": not after.strip()})
    merged = []
    for field in fields:
        previous = merged[-1] if merged else None
        if (field["kind"] == "lista" and previous and previous["kind"] == "lista"
                and previous["heading"] == field["heading"] and field["_p"] == previous["_last"] + 1):
            previous["placeholder"] = f"{previous['placeholder']}\n{field['placeholder']}"[:400]
            previous["_last"] = field["_p"]
            previous["items"] += 1
            continue
        merged.append({**field, "_last": field["_p"], "items": 1})
    if len(merged) > MAX_FIELDS:
        raise InvalidTemplate(f"O modelo tem mais de {MAX_FIELDS} trechos grifados.")
    if not merged:
        raise InvalidTemplate("Não achei nenhum trecho grifado no modelo. Grife (marca-texto) o que deve ser "
                              "preenchido e envie de novo.")
    result = []
    for index, field in enumerate(merged):
        result.append({"id": f"c{index + 1}", **{key: value for key, value in field.items() if not key.startswith("_")},
                       "end": field["_end"]})
    return result


# ---------- Sugestão de conteúdo ----------

def _replace_dots(placeholder: str, tokens: list[str]) -> str | None:
    """Troca cada sequência de pontos do modelo pelo campo correspondente (ex.: 'município de ....-PE')."""
    pieces = DOTS.split(placeholder)
    if len(pieces) - 1 != len(tokens):
        return None
    out = pieces[0]
    for token, piece in zip(tokens, pieces[1:]):
        out += token + piece
    return out.strip()


# (onde procurar, padrão, conteúdo). onde: h = título, b = texto antes, p = texto grifado, r = linha, c = coluna.
# As regras vão da mais específica para a mais geral; vale a primeira que casar.
RULES: list[tuple[str, str, str]] = [
    ("h", r"nome do orgao ou entidade", "{{info.nome_oficial}}"),
    ("h", r"^cnpj", "{{cnpj}}"),
    ("h", r"domicilio|endereco", "{{info.endereco}}"),
    ("p", r"^nome do municipio$", "{{info.municipio}}"),
    ("hp", r"natureza juridica.*municipio de", "dots:{{info.municipio}}"),
    ("h", r"poder legislativo", "{{info.consolidacao_legislativo}}"),
    ("h", r"poder executivo", "{{info.consolidacao_executivo}}"),
    ("hb", r"gestor.*nome:?$", "{{info.gestor_nome}}"),
    ("hb", r"gestor.*cargo:?$", "{{info.gestor_cargo}}"),
    ("hb", r"gestor.*periodo de gestao:?$", "{{info.gestor_periodo}}"),
    ("hb", r"contador.*nome:?$", "{{info.contador_nome}}"),
    ("hb", r"contador.*crc( n[oº°])?:?$", "{{info.contador_crc}}"),
    ("hb", r"contador.*e-?mail:?$", "{{info.contador_email}}"),
    ("hb", r"nota 1\b.*receita orcamentaria de$", "{{bfa.receita_orcamentaria}}"),
    ("hb", r"nota 1\b.*fundeb \($", "{{dado.fundeb_total}}"),
    ("h", r"nota 2\b", "{{bfa.transferencias_recebidas}}"),
    ("h", r"nota 3\b", "{{bfa.outras_movimentacoes_recebidas}}"),
    ("hb", r"nota 4\b.*restos a pagar:?$", "{{bfa.inscricao_rp}}"),
    ("hb", r"nota 4\b.*depositos restituiveis.*:?$", "{{bfa.depositos_recebidos}}"),
    ("hb", r"nota 4\b.*outros recebimentos.*:?$", "{{bfa.outros_recebimentos}}"),
    ("hb", r"nota 4\b.*total:?$", "{{bfa.recebimentos_extra}}"),
    ("h", r"nota 5\b", "{{bfa.saldo_anterior}}"),
    ("h", r"nota 6\b", "{{bfa.despesa_orcamentaria}}"),
    ("h", r"nota 7\b", "{{bfa.transferencias_concedidas}}"),
    ("h", r"nota 8\b", "{{bfa.outras_movimentacoes_concedidas}}"),
    ("hb", r"nota 9\b.*restos a pagar:?$", "{{bfa.pagamento_rp}}"),
    ("hb", r"nota 9\b.*depositos restituiveis.*:?$", "{{bfa.depositos_pagos}}"),
    ("hb", r"nota 9\b.*outros pagamentos.*:?$", "{{bfa.outros_pagamentos}}"),
    ("hb", r"nota 9\b.*total:?$", "{{bfa.pagamentos_extra}}"),
    ("p", r"^positiva ?/ ?negativa$", "{{bfa.variacao_saldo.sentido}}"),
    ("hb", r"nota 10\b.*totalizou$", "{{bfa.saldo_seguinte}}"),
    ("hb", r"nota 10\b.*exercicio de \d{4} \($", "{{bfa.saldo_anterior}}"),
    ("hb", r"nota 10\b.*em 31/12/\d{4} \($", "{{bfa.saldo_seguinte}}"),
    ("hb", r"nota 10\b.*variacao .* de$", "{{bfa.variacao_saldo}}"),
    ("hr", r"deducoes.*fpm", "{{dado.fundeb_fpm.numero}}"),
    ("hr", r"deducoes.*itr", "{{dado.fundeb_itr.numero}}"),
    ("hr", r"deducoes.*icms desonera", "{{dado.fundeb_icms_desoneracao.numero}}"),
    ("hr", r"deducoes.*icms", "{{dado.fundeb_icms.numero}}"),
    ("hr", r"deducoes.*ipi", "{{dado.fundeb_ipi.numero}}"),
    ("hr", r"deducoes.*ipva", "{{dado.fundeb_ipva.numero}}"),
    ("hr", r"deducoes.*total", "{{dado.fundeb_total.numero}}"),
    ("hc", r"nao estao disponiveis.*saldo em 31/12/(\d{4})", "column:caixa_indisponivel"),
    ("hc", r"nao envolvem o uso de caixa.*saldo em 31/12/(\d{4})", "column:sem_caixa"),
]


def suggest(field: dict, year: int | None = None) -> tuple[str, bool | str]:
    """(conteúdo sugerido, True se reconhecido, "padrao" se é texto padrão do modelo, False se não reconhecido)."""
    parts = {"h": norm(field.get("heading", "")), "b": norm(field.get("before", "")),
             "p": norm(field.get("placeholder", "")), "r": norm(field.get("row", "")),
             "c": norm(field.get("column", ""))}
    for where, pattern, content in RULES:
        target = " ".join(parts[letter] for letter in where)
        match = re.search(pattern, target)
        if not match:
            continue
        if content.startswith("dots:"):
            replaced = _replace_dots(field.get("placeholder", ""), [content[5:]])
            if replaced:
                return replaced, True
            continue
        if content.startswith("column:"):
            column_year = int(match.group(1))
            current = year is None or column_year >= year
            key = content[7:] + ("_atual" if current else "_anterior")
            return "{{dado." + key + "}}" if "r$" in parts["p"] else "{{dado." + key + ".numero}}", True
        return content, True
    placeholder = field.get("placeholder", "")
    # Sem pontinhos, o trecho grifado é um texto padrão do time (ex.: "Não há o que registrar..."): fica como está.
    return placeholder, "padrao" if placeholder and not DOTS.search(placeholder) else False


def with_suggestions(fields: list[dict], year: int | None = None) -> list[dict]:
    """Sugestões para os campos do modelo. Nas colunas de saldo, o ano mais recente é o exercício."""
    years = [int(found) for field in fields for found in re.findall(r"31/12/(\d{4})", field.get("column", ""))]
    reference = year or (max(years) if years else None)
    result = []
    for field in fields:
        content, known = suggest(field, reference)
        result.append({**field, "content": content, "suggested": known})
    return result


# ---------- Preenchimento ----------

def _set_text(run, text: str):
    for child in list(run):
        if child.tag in (f"{Q}t", f"{Q}tab", f"{Q}br", f"{Q}cr", f"{Q}delText"):
            run.remove(child)
    lines = text.split("\n")
    for number, line in enumerate(lines):
        if number:
            ET.SubElement(run, f"{Q}br")
        pieces = line.split("\t")
        for index, piece in enumerate(pieces):
            if index:
                ET.SubElement(run, f"{Q}tab")
            if piece:
                node = ET.SubElement(run, f"{Q}t")
                node.text = piece
                node.set(XML_SPACE, "preserve")


def _unmark(run):
    props = run.find(f"{Q}rPr")
    if props is None:
        return
    for tag in (f"{Q}highlight", f"{Q}shd"):
        node = props.find(tag)
        if node is not None:
            props.remove(node)


def _remove(doc: Document, node):
    parent = doc.parents.get(node)
    if parent is not None:
        parent.remove(node)


def fill(content: bytes, values: dict[str, tuple[str, bool]]) -> bytes:
    """values: id do campo -> (texto, completo). Campo incompleto fica grifado para o contador ver."""
    doc = Document(content)
    fields = detect(content)
    paragraphs = list(doc.body.iter(f"{Q}p"))
    plan = []  # (campo, parágrafos, grupos) calculado antes de mexer no documento
    by_paragraph: dict[int, list] = {}
    for index, paragraph in enumerate(paragraphs):
        by_paragraph[index] = _groups(paragraph)
    cursor = {index: 0 for index in by_paragraph}
    order = [index for index in by_paragraph for _ in by_paragraph[index]]
    position = 0
    for field in fields:
        items = field["items"] if field["kind"] == "lista" else 1
        taken = []
        for _ in range(items):
            index = order[position]
            taken.append((paragraphs[index], by_paragraph[index][cursor[index]]))
            cursor[index] += 1
            position += 1
        plan.append((field, taken))
    for field, taken in plan:
        if field["id"] not in values:
            continue
        text, complete = values[field["id"]]
        if field["kind"] == "lista":
            lines = [line.strip() for line in text.split("\n") if line.strip()] or [text.strip()]
            first_paragraph, first_group = taken[0]
            pristine = copy.deepcopy(first_paragraph)
            _set_text(first_group[0], lines[0])
            for run in first_group[1:]:
                _remove(doc, run)
            if complete:
                _unmark(first_group[0])
            for paragraph, _group in taken[1:]:
                _remove(doc, paragraph)
            parent = doc.parents.get(first_paragraph)
            anchor = first_paragraph
            for line in lines[1:]:
                clone = copy.deepcopy(pristine)
                local = {child: node for node in clone.iter() for child in node}
                group = _groups(clone)[0]
                _set_text(group[0], line)
                for run in group[1:]:
                    local[run].remove(run)
                if complete:
                    _unmark(group[0])
                parent.insert(list(parent).index(anchor) + 1, clone)
                anchor = clone
            continue
        _paragraph, group = taken[0]
        _set_text(group[0], text)
        for run in group[1:]:
            _remove(doc, run)
        if complete:
            _unmark(group[0])
    # Marca de parágrafo grifada (aparece no número da lista): sai quando o parágrafo não tem mais nada grifado.
    for paragraph in doc.body.iter(f"{Q}p"):
        props = paragraph.find(f"{Q}pPr")
        if props is not None and props.find(f"{Q}rPr") is not None and not _groups(paragraph):
            _unmark(props)
    return doc.save()


def punctuate(field: dict, text: str) -> str:
    """Fim de frase: valor em reais no fim do parágrafo ganha ponto (ponto e vírgula em item de lista; nada em quadro)."""
    if (not field.get("end") or field.get("kind") == "lista" or field.get("in_grid")
            or not text.startswith(("R$", "-R$")) or text[-1] in ".;:"):
        return text
    return text + (";" if field.get("list_item") else ".")
