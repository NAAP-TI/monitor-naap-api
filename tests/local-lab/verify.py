import json
import re
import time
from http.client import HTTPConnection
from http.cookies import SimpleCookie
from pathlib import Path
from urllib.parse import urlsplit


class Client:
    def __init__(self, hostname="naap-lab.localhost", port=8210):
        self.host = f"{hostname}:{port}"
        self.port = port
        self.cookies = SimpleCookie()

    def request(self, path, expected, *, method="GET", payload=None, session=None):
        headers = {"Host": self.host, "Origin": f"http://{self.host}"}
        if self.cookies:
            headers["Cookie"] = "; ".join(f"{name}={value.value}" for name, value in self.cookies.items())
        if session:
            headers["X-NAAP-Session"] = session
        data = None
        if payload is not None:
            data = json.dumps(payload)
            headers["Content-Type"] = "application/json"
        connection = HTTPConnection("127.0.0.1", self.port, timeout=12)
        try:
            connection.request(method, path, data, headers)
            response = connection.getresponse()
            for name, value in response.getheaders():
                if name.lower() == "set-cookie":
                    self.cookies.load(value)
            body = response.read()
            assert response.status == expected, f"{method} {path}: HTTP {response.status}, esperado {expected}"
            return json.loads(body) if body and response.headers.get_content_type() == "application/json" else body
        finally:
            connection.close()


def verify():
    secret_file = Path(__file__).resolve().parents[2] / "infrastructure/secrets/local-lab/fixture_password"
    password = secret_file.read_text(encoding="utf-8").strip()

    def login(username, expected=204):
        client = Client()
        client.request("/api/sessao", expected, method="POST", payload={"username": username, "password": password})
        return client

    visitor = Client()
    assert visitor.request("/api/saude", 200) == {"status": "ok"}
    assert b"dados fict" in visitor.request("/", 200)
    visitor.request("/api/minhas-carteiras", 401)
    Client("127.0.0.1").request("/", 400)
    Client("naap-lab.localhost", 8211).request("/", 400)
    login("teste.inativo", 401)
    admin = login("teste.admin")
    assert b"Painel de acessos" in admin.request("/gestao", 200)
    assert {group["name"] for group in admin.request("/api/gestao", 200)} >= {"Grupo Aurora (teste)", "Grupo Vale (teste)"}
    temporary = login("teste.temporario")
    temporary.request("/administracao", 200)
    temporary.request("/api/administracao", 200)
    temporary.request("/gestao", 403)

    aurora, entity, vale, empty = (login(f"teste.{name}") for name in ("aurora", "entidade", "vale", "semcarta"))
    for client, portfolio in ((aurora, "Aurora Modelo"), (entity, "Aurora Modelo"), (vale, "Vale Piloto")):
        profile = client.request("/api/minhas-carteiras", 200)
        assert len(profile["municipalities"]) == 1 and portfolio in json.dumps(profile)
        client.request("/gestao", 403)
    assert empty.request("/api/minhas-carteiras", 200)["municipalities"] == []
    note_path = "/api/perfil/carteiras/0000011/anotacao"
    session = aurora.request("/api/sessao", 200)["id"]
    assert aurora.request(note_path, 200, session=session)["revision"] > 0
    for client in (entity, vale):
        client.request(note_path, 404, session=client.request("/api/sessao", 200)["id"])
    entity.request(note_path + "?cnpj=00000000000102", 200, session=entity.request("/api/sessao", 200)["id"])
    preferences = aurora.request("/api/perfil/notificacoes", 200)
    aurora.request("/api/perfil/notificacoes", 200, method="PUT", payload=preferences, session=session)
    assert aurora.request("/api/perfil/notificacoes", 200) == preferences
    print("PASS: login, administração, perfis, isolamento e preferências.")

    query = {"start": "2026-12-01", "end": "2026-12-01", "modality": 6, "cnpj": "00000000000101", "page": 1}

    def search(expected=200, **filters):
        return aurora.request("/api/licitacoes/atualizar", expected, method="POST", payload={**query, **filters})

    first = search()["result"]
    assert first["total"] == 12 and first["pages"] == 2 and len(first["items"]) == 10
    assert aurora.request("/api/licitacoes?start=2026-12-01&end=2026-12-01&modality=6&cnpj=00000000000101", 200)["result"]["cached"]
    time.sleep(3.1)
    assert len(search(page=2)["result"]["items"]) == 2
    time.sleep(3.1)
    assert search(uf="SC")["result"]["items"] == []
    time.sleep(3.1)
    search(502, uf="RR")
    fixture = Client("naap-fixtures.localhost", 8211)
    detail = urlsplit(first["items"][0]["source_url"])
    assert detail.hostname == "naap-fixtures.localhost" and b"PNCP simulado" in fixture.request(detail.path, 200)
    preview = fixture.request("/", 200)
    bundle = re.search(rb'src="\./(assets/[^\"]+\.js)"', preview)[1].decode()
    assert b"Minha equipe" in fixture.request("/" + bundle, 200)
    aurora.request("/api/sessao", 204, method="DELETE", session=session)
    aurora.request("/api/minhas-carteiras", 401)
    print("PASS: consulta, paginação, cache, estado vazio, falha simulada, prévia React e logout.")


if __name__ == "__main__":
    verify()
