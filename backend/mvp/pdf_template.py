"""Modelo do time enviado em PDF: refeito como .docx com os trechos grifados, para seguir o mesmo caminho do Word.

O PDF salvo pelo Word (ou impresso em PDF) desenha o marca-texto como retângulos coloridos atrás do texto. Aqui cada
caractere é posicionado (pdfminer.six), os retângulos coloridos viram grifo e o texto é remontado em parágrafos e
quadros: linhas com colunas separadas formam uma tabela; linhas seguidas e próximas formam um parágrafo. Negrito vem
do nome da fonte. A formatação fina (fontes, recuos, bordas) não volta: por isso o Word segue sendo o formato
recomendado, e o PDF atende quem só tem o modelo assim.
"""
import io
import re
import zipfile
from dataclasses import dataclass, field
from xml.sax.saxutils import escape

MAX_PAGES = 60
GAP_COLUMN = 14.0  # distância (pt) entre trechos da mesma linha que indica outra coluna


NUMBERING = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
             '<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
             '<w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/>'
             '<w:lvlText w:val="\u2022"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr>'
             '</w:lvl></w:abstractNum><w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:start w:val="1"/>'
             '<w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/><w:lvlJc w:val="left"/>'
             '<w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum>'
             '<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>')


class InvalidPdf(ValueError):
    pass


@dataclass
class Char:
    x0: float
    x1: float
    top: float
    size: float
    text: str
    bold: bool
    mark: bool


@dataclass
class Line:
    top: float
    size: float
    segments: list = field(default_factory=list)  # [[Char, ...], ...]


def _colored(color) -> bool:
    """Cor de marca-texto: não branca, não cinza (sombreamento de quadro) e não preta."""
    if not isinstance(color, (list, tuple)) or len(color) not in (3, 4):
        return False
    if len(color) == 4:  # CMYK
        c, m, y, k = (float(value) for value in color)
        color = ((1 - c) * (1 - k), (1 - m) * (1 - k), (1 - y) * (1 - k))
    r, g, b = (float(value) for value in color)
    return max(r, g, b) - min(r, g, b) > 0.25 and max(r, g, b) > 0.5


def _page(layout) -> tuple[list[Line], list[tuple[float, float, float]]]:
    """Linhas de texto da página e bordas verticais de quadros [(x, topo, base)]."""
    from pdfminer.layout import LTChar, LTCurve  # noqa: PLC0415

    height = layout.bbox[3]
    marks, chars, rules = [], [], []

    def visit(item):
        if isinstance(item, LTChar):
            chars.append(item)
        elif isinstance(item, LTCurve):  # LTRect e LTLine também
            if item.fill and _colored(item.non_stroking_color) and item.height < 40:
                marks.append(item.bbox)
            elif item.width < 2.5 and item.height > 6:
                rules.append(((item.x0 + item.x1) / 2, height - item.y1, height - item.y0))
        else:
            for child in getattr(item, "_objs", []) or []:
                visit(child)

    for item in layout:
        visit(item)
    placed = []
    for item in chars:
        if not item.get_text().strip() and item.get_text() != " ":
            continue
        cx, cy = (item.x0 + item.x1) / 2, (item.y0 + item.y1) / 2
        mark = any(x0 - 0.5 <= cx <= x1 + 0.5 and y0 - 0.5 <= cy <= y1 + 0.5 for x0, y0, x1, y1 in marks)
        placed.append(Char(item.x0, item.x1, height - item.y1, item.size, item.get_text(),
                           "bold" in item.fontname.lower(), mark))
    placed.sort(key=lambda char: (round(char.top), char.x0))
    lines: list[Line] = []
    for char in sorted(placed, key=lambda char: char.top):
        line = next((line for line in reversed(lines[-3:]) if abs(line.top - char.top) <= max(2.0, char.size * 0.35)),
                    None)
        if line is None:
            line = Line(char.top, char.size)
            lines.append(line)
        line.segments.append(char)
    result = []
    for line in sorted(lines, key=lambda line: line.top):
        ordered = sorted(line.segments, key=lambda char: char.x0)
        segments, current = [], []
        for char in ordered:
            if current and char.x0 - current[-1].x1 > max(GAP_COLUMN, char.size * 1.6):
                segments.append(current)
                current = []
            current.append(char)
        if current:
            segments.append(current)
        segments = [segment for segment in segments if "".join(char.text for char in segment).strip()]
        words = "".join(char.text for segment in segments for char in segment).strip()
        if line.top > height * 0.85 and re.fullmatch(r"(P[áa]gina\s*)?\d{1,3}(\s*(de|/)\s*\d{1,3})?", words):
            continue  # número da página no rodapé
        if segments:
            result.append(Line(line.top, max(char.size for char in ordered), segments))
    return result, rules


def _with_spaces(chars: list[Char]) -> list[Char]:
    """Espaço entre palavras quando o PDF não traz o caractere de espaço."""
    out = []
    for char in chars:
        if out and char.text != " " and out[-1].text != " " and char.x0 - out[-1].x1 > char.size * 0.18:
            previous = out[-1]
            out.append(Char(previous.x1, char.x0, char.top, char.size, " ", previous.bold and char.bold,
                            previous.mark and char.mark))
        out.append(char)
    return out


def _runs(chars: list[Char]) -> str:
    runs, current, key = [], "", None
    for char in _with_spaces(chars):
        state = (char.bold, char.mark)
        if key is not None and state != key:
            runs.append((key, current))
            current = ""
        key = state
        current += char.text
    if current:
        runs.append((key, current))
    xml = []
    for (bold, mark), text in runs:
        props = ("<w:b/>" if bold else "") + ('<w:highlight w:val="cyan"/>' if mark else "")
        xml.append(f'<w:r>{f"<w:rPr>{props}</w:rPr>" if props else ""}'
                   f'<w:t xml:space="preserve">{escape(text)}</w:t></w:r>')
    return "".join(xml)


def _paragraph(chars: list[Char], listed: int = 0) -> str:
    """listed: 0 = parágrafo, 1 = marcador, 2 ou mais = lista numerada (uma numeração por lista)."""
    bullet = f'<w:numPr><w:ilvl w:val="0"/><w:numId w:val="{listed}"/></w:numPr>' if listed else ""
    return f'<w:p><w:pPr>{bullet}<w:spacing w:after="120"/></w:pPr>{_runs(chars)}</w:p>'


def _columns(rows: list[Line], rules) -> list[float]:
    """Limites das colunas: bordas verticais do quadro no PDF ou, sem bordas, os vãos entre os trechos."""
    top, bottom = rows[0].top - 2, rows[-1].top + rows[-1].size + 2
    edges = []
    for x, start, end in rules:
        if start <= bottom and end >= top and not any(abs(x - edge) < 3 for edge in edges):
            edges.append(x)
    edges.sort()
    if len(edges) >= 3:
        return edges[1:-1]
    spans = sorted((segment[0].x0, segment[-1].x1) for row in rows for segment in row.segments)
    merged = []
    for start, end in spans:
        if merged and start <= merged[-1][1] + 2:
            merged[-1][1] = max(merged[-1][1], end)
        else:
            merged.append([start, end])
    return [(merged[index][1] + merged[index + 1][0]) / 2 for index in range(len(merged) - 1)]


def _table(rows: list[Line], width: float, rules) -> str:
    limits = _columns(rows, rules)
    columns = len(limits) + 1
    twips = int(width * 20 / columns)
    grid = "".join(f'<w:gridCol w:w="{twips}"/>' for _ in range(columns))
    xml = []
    for row in rows:
        cells = [[] for _ in range(columns)]
        for segment in row.segments:
            middle = (segment[0].x0 + segment[-1].x1) / 2
            index = sum(1 for limit in limits if middle > limit)
            if cells[index]:
                cells[index].append(Char(segment[0].x0, segment[0].x0, row.top, row.size, " ", False, False))
            cells[index].extend(segment)
        xml.append("<w:tr>" + "".join(
            f'<w:tc><w:tcPr><w:tcW w:w="{twips}" w:type="dxa"/></w:tcPr><w:p>{_runs(cell)}</w:p></w:tc>'
            for cell in cells) + "</w:tr>")
    borders = "".join(f'<w:{side} w:val="single" w:sz="4" w:space="0" w:color="999999"/>'
                      for side in ("top", "left", "bottom", "right", "insideH", "insideV"))
    return (f'<w:tbl><w:tblPr><w:tblW w:w="{int(width * 20)}" w:type="dxa"/><w:tblBorders>{borders}</w:tblBorders>'
            f"</w:tblPr><w:tblGrid>{grid}</w:tblGrid>{''.join(xml)}</w:tbl><w:p/>")


BULLETS = ("\uf0a7", "\uf0b7", "\u2022", "\u25aa", "\u25cf", "\u25e6", "\u2013 ", "- ")


def _bullet(chars: list[Char]) -> tuple[list[Char] | None, int]:
    """Item de lista: (texto sem o marcador, 1 = marcador ou 2 = numerada); (None, 0) se não é item."""
    chars = _with_spaces(chars)
    text = "".join(char.text for char in chars)
    skip, kind = 0, 0
    for mark in BULLETS:
        if text.lstrip().startswith(mark):
            skip, kind = len(text) - len(text.lstrip()) + len(mark), 1
            break
    number = re.match(r"\s*\d{1,2}[.)]\s", text)
    if not kind and number:
        skip, kind = number.end(), 2
    if not kind:
        return None, 0
    rest = chars[skip:]
    while rest and rest[0].text == " ":
        rest = rest[1:]
    return rest, kind


def _blocks(lines: list[Line], width: float, rules, lists: list[int]) -> list[str]:
    body, table, paragraph, last, listed = [], [], [], None, 0
    right = max((line.segments[-1][-1].x1 for line in lines), default=0.0)
    for line in lines:
        if len(line.segments) > 1:
            if paragraph:
                body.append(_paragraph(paragraph, listed))
                paragraph = []
            table.append(line)
            last = line
            continue
        if table:
            body.append(_table(table, width, rules))
            table = []
            last = None
        chars = line.segments[0]
        item, kind = _bullet(chars)
        if item:
            if kind == 2 and listed < 2:  # nova lista numerada recomeça em 1
                lists.append(len(lists) + 2)
            if paragraph:
                body.append(_paragraph(paragraph, listed))
            paragraph, listed, last = item, (lists[-1] if kind == 2 else 1), line
            continue
        text = "".join(char.text for char in paragraph).rstrip()
        first = "".join(char.text for char in chars[:6])
        joined = (paragraph and last is not None and line.top - last.top <= line.size * 1.45
                  and not text.endswith(":") and abs(chars[0].x0 - paragraph[0].x0) < 40
                  and paragraph[-1].x1 > right - width * 0.12  # linha anterior curta = fim do parágrafo
                  and not re.match(r"\s*(\d{1,2}[.)]|[a-z]\))\s", first))
        if joined:
            paragraph.append(Char(paragraph[-1].x1, chars[0].x0, line.top, line.size, " ", False,
                                  paragraph[-1].mark and chars[0].mark))
            paragraph.extend(chars)
        else:
            if paragraph:
                body.append(_paragraph(paragraph, listed))
            paragraph, listed = list(chars), 0
        last = line
    if table:
        body.append(_table(table, width, rules))
    if paragraph:
        body.append(_paragraph(paragraph, listed))
    return body


def to_docx(content: bytes) -> bytes:
    """PDF do modelo → .docx com os trechos grifados (w:highlight), parágrafos e quadros."""
    from pdfminer.high_level import extract_pages  # noqa: PLC0415 (só quando um PDF é enviado)
    from pdfminer.pdfparser import PDFSyntaxError  # noqa: PLC0415

    body, landscape, width, lists = [], False, 0.0, []
    try:
        for number, layout in enumerate(extract_pages(io.BytesIO(content))):
            if number >= MAX_PAGES:
                break
            page_width, page_height = layout.bbox[2], layout.bbox[3]
            landscape = landscape or page_width > page_height
            width = max(width, page_width - 72)
            lines, rules = _page(layout)
            body.extend(_blocks(lines, page_width - 72, rules, lists))
    except (PDFSyntaxError, ValueError, KeyError, TypeError) as exc:
        raise InvalidPdf("Não foi possível abrir o PDF do modelo.") from exc
    if not body:
        raise InvalidPdf("O PDF não tem texto selecionável. Envie o modelo em Word ou um PDF gerado pelo Word.")
    size = '<w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/>' if landscape else '<w:pgSz w:w="11906" w:h="16838"/>'
    section = f'<w:sectPr>{size}<w:pgMar w:top="720" w:right="720" w:bottom="720" w:left="720"/></w:sectPr>'
    document = ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
                '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
                f"<w:body>{''.join(body)}{section}</w:body></w:document>")
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as archive:
        stamp = archive.writestr

        def write(name, data):  # data fixa: o mesmo PDF gera o mesmo .docx (o envio repetido reaproveita o modelo)
            stamp(zipfile.ZipInfo(name, (2020, 1, 1, 0, 0, 0)), data, zipfile.ZIP_DEFLATED)

        archive.writestr = write
        archive.writestr("[Content_Types].xml", '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/></Types>')
        archive.writestr("word/_rels/document.xml.rels", '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/></Relationships>')
        archive.writestr("word/numbering.xml", NUMBERING.replace("</w:numbering>", "".join(
            f'<w:num w:numId="{number}"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="0">'
            f'<w:startOverride w:val="1"/></w:lvlOverride></w:num>' for number in lists) + "</w:numbering>"))
        archive.writestr("_rels/.rels", '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
        archive.writestr("word/document.xml", document)
    return out.getvalue()
