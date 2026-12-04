import os
import secrets
from argparse import Namespace

import httpx
import psycopg

from backend.mvp.accounts import connect_api, connection, hash_password, session_digest
from backend.mvp.auth import GENERAL_COOKIE, normalize_origin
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
        expect(admin.get(path, headers={"X-NAAP-Session": "stale-browser-session"}), 409)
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


def verify_general_admin(settings, foreign_group, stored, password):
    username = "fixture-general"
    with operator() as db:
        as_operator(db, "bootstrap-admin", stored, username=username, name="Administração nominal")
    try:
        with operator() as db:
            as_operator(db, "bootstrap-admin", stored, username="fixture-second", name="Segundo admin")
    except ValueError:
        pass
    else:
        raise AssertionError("Um segundo bootstrap foi aceito")

    path = "/api/gestao"
    origin = {"Origin": "http://127.0.0.1:8010"}
    with httpx.Client(**settings) as admin, httpx.Client(**settings) as member, httpx.Client(**settings) as temporary:
        def change(operation, status=204, **fields):
            return expect(admin.post(path, headers=origin, json={"operation": operation, **fields}), status)

        expect(admin.get(path), 401)
        expect(admin.post("/api/sessao", json={"username": username, "password": password}), 204)
        expect(admin.get(path, headers={"X-NAAP-Session": "stale-browser-session"}), 409)
        profile = expect(admin.get("/api/minhas-carteiras"), 200).json()
        assert profile["general_admin"] and profile["municipalities"] == []
        verify_preferences(admin, member, sign_in_later=True)
        assert admin.cookies.get(GENERAL_COOKIE) and not admin.cookies.get("naap_session")
        with connect_api() as db:
            assert not db.execute("SELECT 1 FROM naap_auth.credential WHERE username = %s", (username,)).fetchone()
            forged = secrets.token_urlsafe(32)
            db.execute("INSERT INTO naap_auth.session VALUES (%s, %s, now() + interval '1 hour')",
                       (session_digest(forged), username))
        forged_cookie = {"Cookie": f"{GENERAL_COOKIE}={forged}; naap_session={forged}"}
        expect(member.get(path, headers=forged_cookie), 403)
        expect(member.get("/api/minhas-carteiras", headers=forged_cookie), 401)
        for sql in ("SELECT 1 FROM naap_auth.general_session LIMIT 1",
                    "SELECT naap_auth.general_admin_directory(NULL, NULL)"):
            try:
                with connect_api() as db:
                    db.execute(sql)
            except psycopg.errors.InsufficientPrivilege:
                pass
            else:
                raise AssertionError("O papel comum acessou uma operação da Gestão")
        assert expect(admin.get("/"), 303).headers["location"] == "/gestao"
        assert "Painel de acessos" in expect(admin.get("/gestao"), 200).text
        assert {group["name"] for group in expect(admin.get(path), 200).json()} == {
            "Grupo A de teste", "Grupo B de teste"
        }
        expect(admin.post(path, json={"operation": "create-group", "name": "Origem ausente"}), 403)
        expect(admin.post(path, headers={"Origin": "https://example.invalid"},
                          json={"operation": "create-group", "name": "Origem externa"}), 403)
        change("create-group", name="Grupo da gestão")
        groups = expect(admin.get(path), 200).json()
        group = next(item["id"] for item in groups if item["name"] == "Grupo da gestão")
        user = {"group_id": group, "username": "fixture-managed"}
        change("create-account", 422, **user, name="Conta", password=password, general_admin=True)
        change("create-account", **user, name="Conta", password=password)
        change("create-account", 409, **user, name="Duplicada", password=password)
        change("create-municipality", group_id=group, ibge="0000001", name="Município da gestão")
        change("create-entity", group_id=group, ibge="0000001", cnpj="00000000000101", name="Entidade da gestão")
        change("create-entity", group_id=group, ibge="0000001", cnpj="00000000000102", name="Entidade reservada")
        access = {**user, "ibge": "0000001", "cnpj": "00000000000101"}
        change("assign", 422, **user, ibge=access["ibge"])
        change("assign", 409, **{**access, "group_id": str(foreign_group)})
        change("assign", **access)
        assigned = expect(admin.get(path, params={"group_id": group}), 200).json()
        assignment = assigned["assignments"][0]["id"]
        assert assigned["users"] == [{"username": user["username"], "name": "Conta", "enabled": True}]
        assert len(assigned["entities"]) == 2
        expect(member.post("/api/sessao", json={"username": user["username"], "password": password}), 204)
        expect(member.get("/gestao"), 403)
        expect(member.get(path), 403)
        expect(member.post(path, headers=origin, json={"operation": "create-group", "name": "Indevido"}), 403)
        profile = expect(member.get("/api/minhas-carteiras"), 200).json()
        assert "general_admin" not in profile
        assert [entity["name"] for entity in profile["municipalities"][0]["entities"]] == ["Entidade da gestão"]
        expect(temporary.post("/api/sessao", json={"username": "fixture-admin-other", "password": password}), 204)
        expect(temporary.get(path), 403)
        change("revoke", 409, group_id=str(foreign_group), assignment_id=assignment)
        change("revoke", group_id=group, assignment_id=assignment)
        assert expect(member.get("/api/minhas-carteiras"), 200).json()["municipalities"] == []
        change("disable-account", **user)
        expect(member.get("/api/minhas-carteiras"), 401)
        expect(member.post("/api/sessao", json={"username": user["username"], "password": password}), 401)
        with operator() as db:
            events = db.execute(
                "SELECT action FROM naap_portfolio.audit_event WHERE tenant_id = %s "
                "AND actor_service = (SELECT 'general-admin:' || account_id FROM naap_auth.credential WHERE username = %s)",
                (group, username),
            ).fetchall()
            assert sorted(action for action, in events) == sorted([
                "group.created", "account.created", "municipality.created", "entity.created", "entity.created",
                "assignment.created", "assignment.revoked", "account.disabled",
            ])
        expect(admin.delete("/api/sessao"), 204)
        expect(admin.get(path), 401)
    print("PASS: primeiro administrador sem carteira, gestão, limites de acesso, revogação e auditoria.")


PREFERENCES = "/api/perfil/notificacoes"
ORIGIN = {"Origin": "http://127.0.0.1:8010"}
SEARCH = {"start": "2026-12-01", "end": "2026-12-01", "modality": 6, "uf": "MA"}
DEFAULT_PREFERENCES = {"publications": False, "changes": False, "deadlines": False}


def verify_preferences(client, other, *, sign_in_later=False):
    assert expect(client.get(PREFERENCES), 200).json() == DEFAULT_PREFERENCES
    selected = {**DEFAULT_PREFERENCES, "publications": True, "deadlines": True}
    view = expect(client.get("/api/sessao"), 200).json()["id"]
    headers = {**ORIGIN, "X-NAAP-Session": view}
    expect(client.put(PREFERENCES, json=selected), 403)
    expect(client.put(PREFERENCES, headers={"Origin": "https://example.invalid"}, json=selected), 403)
    expect(client.put(PREFERENCES, headers=ORIGIN, json=selected), 409)
    expect(client.put(PREFERENCES, headers=headers, json={**selected, "username": "other-user"}), 422)
    expect(client.put(PREFERENCES, headers=headers, json={**selected, "changes": "true"}), 422)
    assert expect(client.put(PREFERENCES, headers=headers, json=selected), 200).json() == selected
    assert expect(client.get(PREFERENCES), 200).json() == selected
    if sign_in_later:
        expect(other.get(PREFERENCES), 401)
    else:
        expect(other.put(PREFERENCES, headers=headers, json=selected), 409)
        expect(other.get("/api/minhas-carteiras", headers=headers), 409)
        assert expect(other.get(PREFERENCES), 200).json() == DEFAULT_PREFERENCES
    return selected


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
        login = expect(client_a.get("/"), 200)
        assert "Acesse sua conta" in login.text and "/perfil/licitacoes" not in login.text
        for page in ("/perfil", "/perfil/licitacoes", "/gestao", "/administracao"):
            assert expect(client_a.get(page), 303).headers["location"] == "/"
        for page in ("index.html", "portfolio.html", "management.html"):
            expect(client_a.get("/static/" + page), 404)
        expect(client_a.get("/static/login.js"), 200)
        expect(client_a.get("/api/sessao"), 401)
        expect(client_a.get(PREFERENCES), 401)
        expect(client_a.put(PREFERENCES, headers=ORIGIN, json=DEFAULT_PREFERENCES), 401)
        expect(client_a.get("/api/licitacoes", params=SEARCH), 401)
        expect(client_a.post("/api/licitacoes/atualizar", headers=ORIGIN, json=SEARCH), 401)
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
        assert expect(client_a.get("/"), 303).headers["location"] == "/perfil"
        assert expect(client_a.get("/minhas-carteiras"), 303).headers["location"] == "/perfil#carteiras"
        assert "Preferências de avisos" in expect(client_a.get("/perfil"), 200).text
        assert "Consulta de licitações" in expect(client_a.get("/perfil/licitacoes"), 200).text
        expect(client_a.get("/gestao"), 403)
        expect(client_a.get("/administracao"), 403)
        first_session = expect(client_a.get("/api/sessao"), 200).json()
        expect(client_a.get("/api/licitacoes", params=SEARCH), 200)
        expect(client_a.post("/api/licitacoes/atualizar", json=SEARCH), 403)
        expect(client_a.post("/api/licitacoes/atualizar", headers={"Origin": "https://example.invalid"}, json=SEARCH), 403)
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
        selected = verify_preferences(client_a, colleague)
        assert expect(client_b.get(PREFERENCES), 200).json() == DEFAULT_PREFERENCES
        print("PASS: sessão, senha inválida, origem externa e isolamento de tenant, contador e entidade.")

        with operator() as db:
            as_operator(db, "revoke", username=users[0], ibge="0000001", cnpj="00000000000101")
            db.execute("UPDATE naap_auth.session SET expires_at = now() - interval '1 second' WHERE username = %s",
                       (users[2],))
        assert expect(client_a.get("/api/minhas-carteiras"), 200).json()["municipalities"] == []
        expect(client_b.get("/api/minhas-carteiras"), 401)
        expect(client_b.get("/api/licitacoes", params=SEARCH), 401)
        expect(client_b.get(PREFERENCES), 401)
        saved = client_a.cookies.get("naap_session")
        expect(client_a.delete("/api/sessao"), 204)
        expect(client_a.get("/api/minhas-carteiras", headers={"Cookie": f"naap_session={saved}"}), 401)
        expect(client_a.get("/api/licitacoes", params=SEARCH), 401)
        expect(client_a.get(PREFERENCES), 401)
        expect(client_a.post("/api/sessao", json={"username": users[0], "password": password}), 204)
        assert expect(client_a.get("/api/sessao"), 200).json() != first_session
        assert expect(client_a.get(PREFERENCES), 200).json() == selected
        with operator() as db:
            as_operator(db, "disable", username=users[1])
        expect(colleague.get("/api/minhas-carteiras"), 401)
        expect(colleague.get(PREFERENCES), 401)
        print("PASS: revogação de carteira, expiração, logout com revogação do token e conta desativada.")

        print("PASS: perfil protegido, consulta PNCP autenticada e preferências persistentes e isoladas.")

    verify_demo_admin(settings, b, stored, password)
    verify_general_admin(settings, b, stored, password)


if __name__ == "__main__":
    main()
