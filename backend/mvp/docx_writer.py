"""Gerador mínimo de .docx (Office Open XML) sem dependências: títulos, parágrafos e tabelas.

Suficiente para exportar textos prontos para o Word, LibreOffice e Google Docs. Estilos próprios (Título,
Subtítulo, Título 1, Legenda) para o contador ajustar a formatação no editor de uma vez só.
"""
import io
import re
import zipfile
from xml.sax.saxutils import escape

NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
WIDTH = 9071  # largura útil de uma página A4 com as margens abaixo, em twips
FONT = '<w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/>'

CONTENT_TYPES = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>"""
RELS = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>"""
DOCUMENT_RELS = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>"""


def _style(style_id: str, name: str, size: int, *, bold=False, italic=False, before=0, after=120, color=None,
           keep=False, align=None) -> str:
    run = FONT + (f'<w:b/>' if bold else '') + ('<w:i/>' if italic else '') \
        + (f'<w:color w:val="{color}"/>' if color else '') + f'<w:sz w:val="{size}"/><w:szCs w:val="{size}"/>'
    paragraph = f'<w:spacing w:before="{before}" w:after="{after}"/>' + ('<w:keepNext/>' if keep else '') \
        + (f'<w:jc w:val="{align}"/>' if align else '')
    return (f'<w:style w:type="paragraph" w:styleId="{style_id}"><w:name w:val="{name}"/>'
            f'<w:basedOn w:val="Normal"/><w:qFormat/><w:pPr>{paragraph}</w:pPr><w:rPr>{run}</w:rPr></w:style>')


STYLES = (
    f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles {NS}>'
    f'<w:docDefaults><w:rPrDefault><w:rPr>{FONT}<w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="pt-BR"/>'
    f'</w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="276" w:lineRule="auto"/>'
    f'</w:pPr></w:pPrDefault></w:docDefaults>'
    f'<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/>'
    f'<w:pPr><w:jc w:val="both"/></w:pPr></w:style>'
    + _style("Title", "Title", 32, bold=True, after=60, align="center")
    + _style("Subtitle", "Subtitle", 22, italic=True, after=360, color="555555", align="center")
    + _style("Heading1", "heading 1", 24, bold=True, before=240, after=120, keep=True)
    + _style("Caption", "caption", 20, bold=True, before=120, after=60, keep=True)
    + '<w:style w:type="table" w:styleId="Quadro"><w:name w:val="Quadro"/><w:tblPr><w:tblBorders>'
    + ''.join(f'<w:{side} w:val="single" w:sz="4" w:space="0" w:color="999999"/>'
              for side in ("top", "left", "bottom", "right", "insideH", "insideV"))
    + '</w:tblBorders><w:tblCellMar><w:left w:w="80" w:type="dxa"/><w:right w:w="80" w:type="dxa"/>'
    + '</w:tblCellMar></w:tblPr></w:style></w:styles>'
)


# Trechos a completar saem destacados em amarelo para o contador achar no Word.
PENDING = re.compile(r"(\[COMPLETAR[^\]]*\])")


def _run(text: str, bold=False, size=None) -> str:
    runs = []
    for part in PENDING.split(_clean(text)):
        if not part:
            continue
        props = ('<w:b/>' if bold else '') + ('<w:highlight w:val="yellow"/>' if PENDING.fullmatch(part) else '') \
            + (f'<w:sz w:val="{size}"/><w:szCs w:val="{size}"/>' if size else '')
        runs.append(f'<w:r>{f"<w:rPr>{props}</w:rPr>" if props else ""}'
                    f'<w:t xml:space="preserve">{escape(part)}</w:t></w:r>')
    return "".join(runs)


def _clean(text: str) -> str:
    # Caracteres de controle quebram o XML do Word.
    return "".join(char for char in str(text) if char in "\t\n" or ord(char) >= 32)


class Document:
    def __init__(self):
        self.body: list[str] = []

    def _paragraph(self, text: str, style: str | None = None, *, align=None, bold=False, size=None,
                   keep=False) -> str:
        props = (f'<w:pStyle w:val="{style}"/>' if style else '') + ('<w:keepNext/>' if keep else '') \
            + (f'<w:jc w:val="{align}"/>' if align else '')
        return f'<w:p>{f"<w:pPr>{props}</w:pPr>" if props else ""}{_run(text, bold, size) if text else ""}</w:p>'

    def title(self, text: str):
        self.body.append(self._paragraph(text, "Title"))

    def subtitle(self, text: str):
        self.body.append(self._paragraph(text, "Subtitle"))

    def heading(self, text: str):
        self.body.append(self._paragraph(text, "Heading1"))

    def caption(self, text: str):
        self.body.append(self._paragraph(text, "Caption"))

    def paragraph(self, text: str):
        self.body.append(self._paragraph(text))

    def space(self):
        self.body.append("<w:p/>")

    def table(self, columns: list[str], rows: list[list[str]], numeric: list[int] = ()):
        def cell(text, index, header=False, keep=True):
            align = "right" if index in numeric else "left"
            shade = '<w:shd w:val="clear" w:color="auto" w:fill="EDEFF2"/>' if header else ''
            return (f'<w:tc><w:tcPr>{shade}</w:tcPr>'
                    f'{self._paragraph(text, align=align, bold=header, size=19, keep=keep)}</w:tc>')

        # keepNext em todas as linhas menos a última: quadros curtos não se partem entre páginas.
        header = '<w:tr><w:trPr><w:tblHeader/></w:trPr>' + ''.join(
            cell(text, index, True) for index, text in enumerate(columns)) + '</w:tr>'
        body = ''.join('<w:tr><w:trPr><w:cantSplit/></w:trPr>' + ''.join(
            cell(text, index, keep=position < len(rows) - 1) for index, text in enumerate(row)) + '</w:tr>'
            for position, row in enumerate(rows))
        first = int(WIDTH * 0.4) if len(columns) > 1 else WIDTH
        widths = [first] + [(WIDTH - first) // (len(columns) - 1)] * (len(columns) - 1)
        self.body.append('<w:tbl><w:tblPr><w:tblStyle w:val="Quadro"/><w:tblW w:w="5000" w:type="pct"/></w:tblPr>'
                         + '<w:tblGrid>' + ''.join(f'<w:gridCol w:w="{width}"/>' for width in widths)
                         + '</w:tblGrid>'
                         + header + body + '</w:tbl>')
        self.body.append(self._paragraph(""))

    def build(self) -> bytes:
        document = (f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document {NS}><w:body>'
                    + ''.join(self.body)
                    + '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/>'
                    + '<w:pgMar w:top="1418" w:right="1134" w:bottom="1134" w:left="1701" w:header="709" '
                    + 'w:footer="709" w:gutter="0"/></w:sectPr></w:body></w:document>')
        buffer = io.BytesIO()
        with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
            archive.writestr("[Content_Types].xml", CONTENT_TYPES)
            archive.writestr("_rels/.rels", RELS)
            archive.writestr("word/_rels/document.xml.rels", DOCUMENT_RELS)
            archive.writestr("word/document.xml", document)
            archive.writestr("word/styles.xml", STYLES)
        return buffer.getvalue()
