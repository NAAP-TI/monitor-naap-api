import re
from pathlib import Path
from tempfile import mkdtemp

from fastapi.responses import FileResponse

from backend.mvp import auth
from lab_pncp import configure

auth.LOCAL_HOSTS.append("naap-lab.localhost")
configure()

from backend.mvp import app as portal

app = portal.app
pages = Path(mkdtemp(prefix="naap-lab-"))
banner = (
    '<aside class="lab-banner" aria-label="Ambiente de testes">'
    '<strong>Laboratório local · dados fictícios</strong>'
    '<a href="http://naap-fixtures.localhost:8211/#lider/equipe">Prévia da liderança</a></aside>'
)
for page in portal.FRONTEND.glob("*.html"):
    html = page.read_text(encoding="utf-8")
    html = html.replace("</head>", '<link rel="stylesheet" href="/laboratorio.css">\n</head>', 1)
    html = re.sub(r"(<main\b[^>]*>)", lambda match: match[0] + banner, html, count=1)
    html = html.replace("https://pncp.gov.br/app/editais", "http://naap-fixtures.localhost:8211/pncp/")
    html = html.replace("Portal Nacional de<br>Contratações Públicas", "PNCP simulado").replace("Fonte oficial", "Fonte de teste")
    html = html.replace("Consulte publicações oficiais", "Consulte publicações fictícias")
    html = html.replace("Dados públicos do PNCP", "Dados fictícios do PNCP simulado")
    (pages / page.name).write_text(html, encoding="utf-8")
portal.FRONTEND = pages


@app.get("/laboratorio.css", include_in_schema=False)
def laboratory_styles():
    return FileResponse(Path(__file__).with_name("lab.css"), media_type="text/css")
