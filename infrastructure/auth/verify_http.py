import os
import secrets
from argparse import Namespace

import httpx

from backend.mvp.accounts import connection, hash_password
from backend.mvp.auth import normalize_origin
from backend.mvp.provision import manage


def operator():
    return connection(os.environ["NAAP_DB_ADMIN_USER"], "NAAP_DB_ADMIN_PASSWORD_FILE")


def as_operator(db, command, password=None, **arguments):
    return manage(db, Namespace(command=command, **arguments), password)


def expect(response, status):
    if response.status_code != status:
        raise AssertionError(f"{response.request.method} {response.request.url.path}: "
                             f"expected HTTP {status}, got {response.status_code}")
    return response


def verify_demo_admin(settings, foreign_group, stored, password):
    usernames = ("fixture-admin", "fixture-admin-other")
    with operator() as db:
        for username in usernames:
            as_operator(db, "temporary-admin", stored, username=username)

    origin = {"Origin": "http://127.0.0.1:8010"}
    path = "/api/administracao"
    with httpx.Client(**settings) as admin, httpx.Client(**settings) as other, httpx.Client(**settings) as member:
        expect(admin.get(path), 401)
        expect(admin.post("/api/sessao", json={"username": usernames[0], "password": password}), 204)
        assert expect(admin.get("/api/minhas-carteiras"), 200).json()["temporary_admin"] is True
        assert expect(admin.get(path), 200).json()["groups"] == []
        assert "Grupos e usuários" in expect(admin.get("/administracao"), 200).text
        expect(admin.post(path + "/grupos", json={"name": "Grupo Novo"}), 403)
        expect(admin.post(path + "/grupos", headers=origin, json={"name": "  "}), 422)
        group = expect(admin.post(path + "/grupos", headers=origin, json={"name": "Grupo Novo"}), 201).json()["id"]
        expect(admin.post(path + "/grupos", headers=origin, json={"name": " grupo novo "}), 409)

        payload = {"group_id": foreign_group, "name": "Contador", "username": "fixture-new", "password": password}
        expect(admin.post(path + "/usuarios", headers=origin, json=payload), 403)
        payload["group_id"] = group
        expect(other.post("/api/sessao", json={"username": usernames[1], "password": password}), 204)
        assert expect(other.get(path), 200).json()["groups"] == []
        expect(other.post(path + "/usuarios", headers=origin, json=payload), 403)
        expect(admin.post(path + "/usuarios", headers=origin, json={**payload, "role": "admin"}), 422)
        expect(admin.post(path + "/usuarios", headers=origin, json=payload), 201)
        expect(admin.post(path + "/usuarios", headers=origin, json=payload), 409)
        assert expect(admin.get(path), 200).json()["groups"] == [{"id": group, "name": "Grupo Novo", "members": 1}]

        expect(member.post("/api/sessao", json={"username": payload["username"], "password": password}), 204)
        assert expect(member.get("/api/minhas-carteiras"), 200).json() == {
            "account": "Contador", "group": "Grupo Novo", "municipalities": []
        }
        expect(member.get(path), 403)
        expect(member.post(path + "/grupos", headers=origin, json={"name": "Grupo indevido"}), 403)
        with operator() as db:
            actions = db.execute(
                "SELECT action FROM naap_portfolio.audit_event WHERE actor_account_id = "
                "(SELECT account_id FROM naap_auth.credential WHERE username = %s) ORDER BY action",
                (usernames[0],),
            ).fetchall()
            assert actions == [("account.created",), ("group.created",)]
            db.execute("UPDATE naap_auth.credential SET temporary_admin_until = now() WHERE username = %s",
                       (usernames[0],))
        expect(admin.get(path), 403)
        expect(admin.get("/api/minhas-carteiras"), 401)
        expect(admin.post("/api/sessao", json={"username": usernames[0], "password": password}), 401)
    print("PASS: administração temporária, auditoria, expiração, validação e isolamento entre administradores.")


def main():
    assert normalize_origin("https://Portal.example.invalid:443") == "https://portal.example.invalid"
    for origin in ("http://example.invalid", "https://example.invalid:99999", "https://example.invalid/path"):
        try:
            normalize_origin(origin)
        except ValueError:
            continue
        raise AssertionError("Origem inválida aceita")
    password = secrets.token_urlsafe(27)
    stored = hash_password(password)
    users = ("fixture-a", "fixture-colleague", "fixture-b")
    with operator() as db:
        a = as_operator(db, "group", name="Grupo A de teste")
        b = as_operator(db, "group", name="Grupo B de teste")
        as_operator(db, "account", stored, tenant=a, username=users[0], name="Contador A")
        as_operator(db, "account", stored, tenant=a, username=users[1], name="Colega sem atribuição")
        as_operator(db, "account", stored, tenant=b, username=users[2], name="Contador B")
        as_operator(db, "municipality", tenant=a, ibge="0000001", name="Prefeitura A")
        as_operator(db, "municipality", tenant=a, ibge="0000003", name="Prefeitura não atribuída")
        as_operator(db, "municipality", tenant=b, ibge="0000002", name="Prefeitura B")
        as_operator(db, "entity", tenant=a, ibge="0000001", cnpj="00000000000101", name="Entidade A")
        as_operator(db, "entity", tenant=a, ibge="0000001", cnpj="00000000000102", name="Entidade A reservada")
        as_operator(db, "entity", tenant=b, ibge="0000002", cnpj="00000000000103", name="Entidade B")
        as_operator(db, "assign", username=users[0], ibge="0000001", cnpj="00000000000101")
        as_operator(db, "assign", username=users[2], ibge="0000002", cnpj=None)

    settings = {"base_url": "http://mvp:8010", "headers": {"Host": "127.0.0.1:8010"}, "timeout": 10}
    with httpx.Client(**settings) as client_a, httpx.Client(**settings) as colleague, httpx.Client(**settings) as client_b:
        expect(client_a.get("/api/saude"), 200)
        assert "Minhas Carteiras" in expect(client_a.get("/minhas-carteiras"), 200).text
        expect(client_a.get("/api/minhas-carteiras"), 401)
        expect(client_a.post("/api/sessao", json={"username": users[0], "password": "incorreta"}), 401)
        for _ in range(5):
            expect(client_a.post("/api/sessao", json={"username": "fixture-unknown", "password": "incorreta"}), 401)
        expect(client_a.post("/api/sessao", json={"username": "fixture-unknown", "password": "incorreta"}), 429)
        invalid = "f" * 129
        response = expect(client_a.post("/api/sessao", json={"username": users[0], "password": invalid}), 422)
        assert invalid not in response.text, "A resposta de validação repetiu a senha."
        expect(client_a.post("/api/sessao", headers={"Origin": "https://example.invalid"},
                             json={"username": users[0], "password": password}), 403)
        auth = expect(client_a.post("/api/sessao", json={"username": users[0], "password": password}), 204)
        cookie = auth.headers["set-cookie"].lower()
        assert "httponly" in cookie and "samesite=lax" in cookie and "max-age=28800" in cookie
        portfolio_a = expect(client_a.get("/api/minhas-carteiras", params={"tenant": b, "account": users[2]}), 200)
        data_a = portfolio_a.json()
        assert data_a["group"] == "Grupo A de teste"
        assert [row["name"] for row in data_a["municipalities"]] == ["Prefeitura A"]
        assert [row["name"] for row in data_a["municipalities"][0]["entities"]] == ["Entidade A"]

        expect(colleague.post("/api/sessao", json={"username": users[1], "password": password}), 204)
        assert expect(colleague.get("/api/minhas-carteiras"), 200).json()["municipalities"] == []
        expect(client_b.post("/api/sessao", json={"username": users[2], "password": password}), 204)
        data_b = expect(client_b.get("/api/minhas-carteiras"), 200).json()
        assert data_b["group"] == "Grupo B de teste"
        assert [row["name"] for row in data_b["municipalities"]] == ["Prefeitura B"]
        assert [row["name"] for row in data_b["municipalities"][0]["entities"]] == ["Entidade B"]
        print("PASS: sessão, senha inválida, origem externa e isolamento de tenant, contador e entidade.")

        with operator() as db:
            as_operator(db, "revoke", username=users[0], ibge="0000001", cnpj="00000000000101")
            db.execute("UPDATE naap_auth.session SET expires_at = now() - interval '1 second' WHERE username = %s",
                       (users[2],))
        assert expect(client_a.get("/api/minhas-carteiras"), 200).json()["municipalities"] == []
        expect(client_b.get("/api/minhas-carteiras"), 401)
        saved = client_a.cookies.get("naap_session")
        expect(client_a.delete("/api/sessao"), 204)
        expect(client_a.get("/api/minhas-carteiras", headers={"Cookie": f"naap_session={saved}"}), 401)
        with operator() as db:
            as_operator(db, "disable", username=users[1])
        expect(colleague.get("/api/minhas-carteiras"), 401)
        print("PASS: revogação de carteira, expiração, logout com revogação do token e conta desativada.")

        expect(client_a.get("/api/licitacoes?start=2026-12-01&end=2026-12-01&modality=6&uf=MA"), 200)
        print("PASS: consulta pública sem sessão e sem chamada externa.")

    verify_demo_admin(settings, b, stored, password)


if __name__ == "__main__":
    main()
