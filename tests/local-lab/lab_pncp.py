from backend.mvp import pncp


def configure():
    pncp.PUBLICATION_URL = "http://fixtures:8211/pncp/publicacoes"
    pncp.DETAIL_URL = "http://naap-fixtures.localhost:8211/pncp/orgaos"
