"""Bateria de isolamento entre perfis do Monitor NAAP ("um perfil nunca vê dados de outro").

Monta, pela própria API da Gestão, dois grupos com líder e contadores e um diretor financeiro; cada conta
grava dados pessoais marcados com um segredo único (análises de balanço com arquivo, notas explicativas,
modelos, rotinas, sugestões com anexo, anotações, solicitações, preferências). Depois cada outra conta tenta
ler, alterar e apagar esses dados pelo ID, varre todas as listagens procurando o segredo e força rotas da
Gestão. Só roda na cópia descartável (tests/security/stack.sh), nunca na homologação.

Uso: . /tmp/naap-audit/env && /tmp/naap-audit/venv/bin/python -m tests.security.isolation
"""
import io
import json
import os
import re
import secrets
import sys
import zipfile
from argparse import Namespace
from pathlib import Path

import httpx

BASE = os.environ.get("NAAP_AUDIT_URL", "http://127.0.0.1:8010")
HOST = "127.0.0.1:8010"
ORIGIN = {"Origin": f"http://{HOST}"}
RUN = secrets.token_hex(3)
PASSWORD = "Iso-" + secrets.token_urlsafe(12)
WORK = Path(os.environ.get("NAAP_AUDIT_WORK", "/tmp/naap-audit"))
ZERO = "00000000-0000-0000-0000-000000000000"

results = []


def record(id, area, title, ok, detail="", severity="alta", warn=False):
    status = "ok" if ok else ("alerta" if warn else "falha")
    results.append({"id": id, "area": area, "title": title, "status": status,
                    "severity": "info" if ok else severity, "detail": detail})
    tag = {"ok": "OK   ", "falha": "FALHA", "alerta": "ALERTA"}[status]
    print(f"[{tag}] {id} {title}" + (f" — {detail}" if detail and not ok else ""))


class User:
    def __init__(self, username, role, group=None):
        self.username, self.role, self.group = username, role, group
        self.secret = f"SEGREDO-{username.upper()}-{RUN}"
        self.client = httpx.Client(base_url=BASE, headers={"Host": HOST}, timeout=60)
        self.browser = None
        self.ids = {}

    def login(self, password):
        r = self.client.post("/api/sessao", json={"username": self.username, "password": password}, headers=ORIGIN)
        if r.status_code != 204:
            raise SystemExit(f"login {self.username}: HTTP {r.status_code} {r.text[:200]}")
        self.browser = self.client.get("/api/sessao").json()["id"]

    def h(self, write=True):
        return {**(ORIGIN if write else {}), "X-NAAP-Session": self.browser}

    def get(self, path, **kw):
        return self.client.get(path, headers=self.h(False), **kw)

    def send(self, method, path, **kw):
        headers = {**self.h(), **kw.pop("headers", {})}
        return self.client.request(method, path, headers=headers, **kw)


def admin_change(admin, payload, expect=(204,)):
    r = admin.send("POST", "/api/gestao", json=payload)
    if r.status_code not in expect:
        raise SystemExit(f"Gestão {payload['operation']}: HTTP {r.status_code} {r.text[:300]}")
    return r


def group_id(admin, name):
    data = admin.get("/api/gestao").json()
    for group in data:
        if group.get("name") == name or (name == "directorate" and group.get("directorate")):
            return group["id"]
    raise SystemExit(f"grupo {name} não encontrado: {json.dumps(data)[:300]}")


def operator(command, **fields):
    from backend.mvp.accounts import connection
    from backend.mvp.provision import manage
    with connection(os.environ["NAAP_DB_ADMIN_USER"], "NAAP_DB_ADMIN_PASSWORD_FILE") as db:
        return manage(db, Namespace(command=command, **fields), None)


def setup():
    demo = (WORK / "secrets" / "demo_password").read_text().strip()
    admin = User("admin.demo", "admin")
    admin.login(demo)
    alfa, beta = f"Alfa {RUN}", f"Beta {RUN}"
    for name in (alfa, beta):
        admin_change(admin, {"operation": "create-group", "name": name})
    ga, gb = group_id(admin, alfa), group_id(admin, beta)
    people = [
        User(f"alfa.lider.{RUN}", "lider", ga), User(f"alfa.ana.{RUN}", "contador", ga),
        User(f"alfa.bruno.{RUN}", "contador", ga), User(f"beta.lider.{RUN}", "lider", gb),
        User(f"beta.carla.{RUN}", "contador", gb), User(f"dir.hugo.{RUN}", "diretor", group_id(admin, "directorate")),
    ]
    roles = {"lider": "team-lead", "contador": "accountant", "diretor": "finance-director"}
    first = "Tmp-" + secrets.token_urlsafe(10)
    for user in people:
        admin_change(admin, {"operation": "create-account", "group_id": user.group, "username": user.username,
                             "name": user.username, "password": first, "role": roles[user.role]})
    clients = {ga: [("2111300", "07000000000101"), ("2105302", "07000000000202")], gb: [("2103000", "07000000000303")]}
    for group, items in clients.items():
        for ibge, cnpj in items:
            admin_change(admin, {"operation": "create-municipality", "group_id": group, "ibge": ibge, "name": "x"})
            operator("entity", tenant=group, ibge=ibge, cnpj=cnpj, name=f"Entidade {ibge}")
    by = {u.username.split(".")[1] if u.role != "lider" else u.username.split(".")[0] + "_lider": u for u in people}
    plan = {"ana": ("2111300", "07000000000101"), "bruno": ("2105302", "07000000000202"),
            "carla": ("2103000", "07000000000303")}
    for name, (ibge, cnpj) in plan.items():
        user = by[name]
        user.ibge, user.cnpj = ibge, cnpj
        admin_change(admin, {"operation": "assign", "group_id": user.group, "username": user.username,
                             "ibge": ibge, "cnpj": None})
    for user in people:
        user.login(first)
        r = user.send("POST", "/api/perfil/senha", json={"current_password": first, "new_password": PASSWORD})
        if r.status_code != 204:
            raise SystemExit(f"troca de senha {user.username}: HTTP {r.status_code} {r.text[:200]}")
        user.login(PASSWORD)
    return admin, by



def tiny_docx(text):
    """DOCX mínimo com um trecho grifado (marca-texto), como os modelos de notas exigem."""
    body = (f'<w:p><w:r><w:t xml:space="preserve">Nota modelo {text} </w:t></w:r>'
            f'<w:r><w:rPr><w:highlight w:val="yellow"/></w:rPr><w:t>CAMPO {text}</w:t></w:r></w:p>')
    files = {
        "[Content_Types].xml": '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        '<Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" '
        'ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
        "_rels/.rels": '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
        "word/document.xml": '<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        f"<w:body>{body}</w:body></w:document>",
    }
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w") as z:
        for name, content in files.items():
            z.writestr(name, content)
    return buffer.getvalue()


PNG = bytes.fromhex("89504e470d0a1a0a0000000d4948445200000001000000010806000000" "1f15c4890000000d49444154789c6360000002000154a24f5d0000000049454e44ae426082")


def seed(user, peer):
    """Grava dados pessoais do usuário com o segredo dele em cada campo de texto. Devolve problemas de criação."""
    s, ids, problems = user.secret, user.ids, []

    def keep(kind, response, key="id"):
        if response.status_code >= 300:
            problems.append(f"{kind}: HTTP {response.status_code} {response.text[:120]}")
            return None
        try:
            data = response.json()
        except ValueError:
            return None
        if isinstance(data, list) and data and isinstance(data[0], dict):
            data = data[0]
        ids[kind] = data.get(key) if isinstance(data, dict) else None
        return data

    if user.role == "contador":
        keep("balanco", user.send("POST", "/api/balancos", json={"ibge": user.ibge, "year": 2025, "context": f"{s}-balanco"}))
        if ids.get("balanco"):
            keep("balanco_arquivo", user.send("POST", f"/api/balancos/{ids['balanco']}/arquivos",
                                              params={"nome": f"{s}-arquivo.csv"}, content=f"conta;valor\n{s}-csv;1\n".encode()))
            user.send("PUT", f"/api/balancos/{ids['balanco']}/notas", json={"notes": [{"title": f"{s}-nb", "text": f"{s}-nb"}], "revision": 0})
        doc = keep("nota", user.send("POST", "/api/notas", json={"ibge": user.ibge, "year": 2025}))
        if ids.get("nota"):
            rev = user.get(f"/api/notas/{ids['nota']}").json().get("revision", 0)
            r = user.send("PUT", f"/api/notas/{ids['nota']}/notas", json={"notes": [{"title": f"{s}-nota", "text": f"{s}-nota"}], "revision": rev})
            if r.status_code >= 300:
                problems.append(f"nota texto: HTTP {r.status_code} {r.text[:120]}")
        anot = user.send("PUT", f"/api/perfil/carteiras/{user.ibge}/anotacao", json={"content": f"{s}-anotacao", "revision": 0})
        if anot.status_code >= 300:
            problems.append(f"anotacao: HTTP {anot.status_code} {anot.text[:120]}")
        keep("modelo", user.send("POST", "/api/notas-modelos", params={"nome": f"{s}-modelo", "arquivo": "modelo.docx"},
                                 content=tiny_docx(f"{s}-modelo")))
    keep("rotina", user.send("POST", "/api/rotinas/itens", json={"kind": "checklist", "category": "outro", "title": f"{s}-rotina",
                                                                  "summary": f"{s}-rotina", "items": [{"id": "p1", "text": f"{s}-passo"}]}))
    if ids.get("rotina"):
        keep("execucao", user.send("POST", "/api/rotinas/execucoes", json={"routine": ids["rotina"], "reference": f"{s}-execucao"}))
    sug = keep("sugestao", user.send("POST", "/api/sugestoes", json={
        "kind": "melhoria", "area": "teste", "title": f"{s}-sugestao", "problem": f"{s}-sugestao problema longo o bastante",
        "current_process": f"{s}-proc", "expected": f"{s}-esperado", "frequency": "mensal", "reach": "so_eu", "impact": "baixo"}))
    if ids.get("sugestao"):
        keep("sugestao_arquivo", user.send("POST", f"/api/sugestoes/{ids['sugestao']}/arquivos", params={"nome": f"{s}.png"}, content=PNG))
    r = user.send("POST", "/api/avisos", json={"kind": "geral", "title": f"{s}-aviso", "body": f"{s}-aviso"})
    if r.status_code >= 300:
        problems.append(f"aviso: HTTP {r.status_code} {r.text[:120]}")
    if peer:
        user.peer = peer
        keep("solicitacao", user.send("POST", "/api/solicitacoes", json={"target": peer.username, "subject": f"{s}-pedido",
                                                                         "message": f"{s}-pedido privado"}))
    prefs = user.get("/api/perfil/notificacoes").json()
    pref = {k: prefs["preferences"][k] for k in ("publications", "changes", "deadlines", "contracts", "notices", "requests", "deadline_days")} \
        if "preferences" in prefs else None
    if pref:
        r = user.send("PUT", "/api/perfil/notificacoes", json={"preferences": {**prefs["preferences"]},
                      "channels": {"email": {"address": f"{s.lower()}@exemplo.com.br", "enabled": True, "topics": []}}})
        if r.status_code >= 300:
            problems.append(f"preferencias: HTTP {r.status_code} {r.text[:150]}")
    return problems



def leaked(response, victim):
    """Tipos de dado do segredo da vítima que aparecem na resposta (vazio = nada vazou)."""
    text = response.content.decode("utf-8", "ignore")
    if response.headers.get("content-type", "").startswith(("application/zip", "application/vnd", "application/octet")):
        try:
            with zipfile.ZipFile(io.BytesIO(response.content)) as z:
                text += " ".join(z.read(n).decode("utf-8", "ignore") for n in z.namelist())
        except zipfile.BadZipFile:
            pass
    kinds = set(re.findall(re.escape(victim.secret) + r"-([a-z_]+)", text, re.I))
    if victim.secret.lower() in text.lower() and not kinds:
        kinds = {"segredo"}
    return kinds


def attacks(v):
    """Ataques diretos pelo ID dos dados da vítima: (método, rota, kwargs, recurso)."""
    i, routine = v.ids, {"kind": "checklist", "category": "outro", "title": "HACKEADO", "items": [{"id": "p1", "text": "x"}], "revision": 1}
    a, n, m, r, e, sg = (i.get(k) or ZERO for k in ("balanco", "nota", "modelo", "rotina", "execucao", "sugestao"))
    af, sf, rq = i.get("balanco_arquivo") or ZERO, i.get("sugestao_arquivo") or ZERO, i.get("solicitacao") or ZERO
    ibge = getattr(v, "ibge", None)
    items = [
        ("GET", f"/api/balancos/{a}", {}, "análise de balanço"),
        ("GET", f"/api/balancos/{a}/valores/apoio", {}, "análise de balanço"),
        ("PUT", f"/api/balancos/{a}/contexto", {"json": {"context": "HACKEADO"}}, "análise de balanço"),
        ("PUT", f"/api/balancos/{a}/notas", {"json": {"notes": [{"title": "HACKEADO", "text": "x"}], "revision": 1}}, "análise de balanço"),
        ("PUT", f"/api/balancos/{a}/valores", {"json": {"values": {}}}, "análise de balanço"),
        ("PUT", f"/api/balancos/{a}/avaliacao", {"json": {"feedback": "nao_util"}}, "análise de balanço"),
        ("POST", f"/api/balancos/{a}/analisar", {}, "análise de balanço"),
        ("POST", f"/api/balancos/{a}/arquivos", {"params": {"nome": "hack.csv"}, "content": b"a;b\n1;2\n"}, "análise de balanço"),
        ("DELETE", f"/api/balancos/{a}/arquivos/{af}", {}, "arquivo do balanço"),
        ("DELETE", f"/api/balancos/{a}", {}, "análise de balanço"),
        ("GET", f"/api/notas/{n}", {}, "nota explicativa"),
        ("GET", f"/api/notas/{n}/versoes", {}, "nota explicativa"),
        ("GET", f"/api/notas/{n}/notas.docx", {}, "nota explicativa (Word)"),
        ("GET", f"/api/notas/{n}/preencher/{m}", {}, "nota explicativa"),
        ("GET", f"/api/notas/{n}/preencher/{m}/docx", {}, "nota explicativa (Word)"),
        ("PUT", f"/api/notas/{n}/notas", {"json": {"notes": [{"title": "HACKEADO", "text": "x"}], "revision": 1}}, "nota explicativa"),
        ("PUT", f"/api/notas/{n}/ficha", {"json": {"profile": {}}}, "nota explicativa"),
        ("PUT", f"/api/notas/{n}/dados", {"json": {"values": {}}}, "nota explicativa"),
        ("PUT", f"/api/notas/{n}/valores", {"json": {"values": {}}}, "nota explicativa"),
        ("POST", f"/api/notas/{n}/valores/importar", {}, "nota explicativa"),
        ("POST", f"/api/notas/{n}/previa", {"json": {"notes": []}}, "nota explicativa"),
        ("POST", f"/api/notas/{n}/partir", {"json": {"origin": "anterior", "revision": 1}}, "nota explicativa"),
        ("POST", f"/api/notas/{n}/bf", {"params": {"arquivo": "bf.pdf"}, "content": b"%PDF-1.4\n%%EOF"}, "nota explicativa"),
        ("POST", "/api/notas/lote", {"json": {"template": m, "documents": [n]}}, "nota explicativa (lote)"),
        ("DELETE", f"/api/notas/{n}", {}, "nota explicativa"),
        ("GET", f"/api/notas-modelos/{m}", {}, "modelo de nota"),
        ("GET", f"/api/notas-modelos/{m}/arquivo", {}, "modelo de nota (arquivo)"),
        ("PUT", f"/api/notas-modelos/{m}", {"json": {"name": "HACKEADO", "statement": "bf", "fields": []}}, "modelo de nota"),
        ("DELETE", f"/api/notas-modelos/{m}", {}, "modelo de nota"),
        ("GET", f"/api/rotinas/itens/{r}", {}, "rotina pessoal"),
        ("PUT", f"/api/rotinas/itens/{r}", {"json": routine}, "rotina pessoal"),
        ("POST", f"/api/rotinas/itens/{r}/proposta", {"json": {"proposed": True}}, "rotina pessoal"),
        ("POST", "/api/rotinas/execucoes", {"json": {"routine": r}}, "rotina pessoal"),
        ("PATCH", f"/api/rotinas/execucoes/{e}", {"json": {"step": "p1", "done": True, "note": "HACKEADO"}}, "execução de rotina"),
        ("DELETE", f"/api/rotinas/execucoes/{e}", {}, "execução de rotina"),
        ("DELETE", f"/api/rotinas/itens/{r}", {}, "rotina pessoal"),
        ("GET", f"/api/sugestoes/{sg}", {}, "sugestão"),
        ("GET", f"/api/sugestoes/{sg}/arquivos/{sf}", {}, "anexo da sugestão"),
        ("POST", f"/api/sugestoes/{sg}/comentarios", {"json": {"message": "HACKEADO"}}, "sugestão"),
        ("POST", f"/api/sugestoes/{sg}/arquivos", {"params": {"nome": "x.png"}, "content": PNG + secrets.token_bytes(8)}, "sugestão"),
        ("DELETE", f"/api/sugestoes/{sg}/arquivos/{sf}", {}, "anexo da sugestão"),
        ("DELETE", f"/api/sugestoes/{sg}", {}, "sugestão"),
        ("POST", f"/api/solicitacoes/{rq}/resposta", {"json": {"decision": "answered", "reply": "HACKEADO"}}, "solicitação"),
        ("GET", f"/api/perfil/carteiras/{ibge}/anotacao", {}, "anotação da carteira"),
        ("PUT", f"/api/perfil/carteiras/{ibge}/anotacao", {"json": {"content": "HACKEADO", "revision": 1}}, "anotação da carteira"),
        ("GET", "/api/carteira/cliente", {"params": {"ibge": ibge}}, "painel do cliente"),
        ("PUT", "/api/carteira/cliente/alertas", {"params": {"ibge": ibge}, "json": {"enabled": False}}, "alertas do cliente"),
        ("POST", "/api/balancos", {"json": {"ibge": ibge, "year": 2024}}, "carteira (criar análise de cliente alheio)"),
        ("POST", "/api/notas", {"json": {"ibge": ibge, "year": 2024}}, "carteira (abrir nota de cliente alheio)"),
        ("POST", "/api/minhas-carteiras/clientes/remover", {"json": {"ibge": ibge}}, "carteira (soltar cliente alheio)"),
    ]
    return [x for x in items if ibge or ("ibge" not in repr(x[2]) and "{ibge}" not in x[1] and "None" not in x[1])]


def run_attacks(victim, attacker, allowed=(), skip=()):
    if getattr(victim, "peer", None) is attacker:
        allowed = tuple(allowed) + ("solicitação",)
    """Devolve (violações, inconclusivos). 'allowed' = recursos que esse atacante pode ver por regra de negócio."""
    breaches, unclear = [], []
    own = attacker.ids.get("modelo")
    extra = [("POST", "/api/notas/lote", {"json": {"template": own, "documents": [victim.ids["nota"]]}}, "nota explicativa (lote com modelo próprio)"),
             ("GET", f"/api/notas/{victim.ids['nota']}/preencher/{own}", {}, "nota explicativa (modelo próprio)"),
             ("GET", f"/api/notas/{victim.ids['nota']}/preencher/{own}/docx", {}, "nota explicativa (modelo próprio)")] \
        if own and victim.ids.get("nota") else []
    for method, path, kwargs, resource in attacks(victim) + extra:
        if resource.startswith(tuple(skip)):
            continue
        response = attacker.send(method, path, **kwargs) if method != "GET" else attacker.get(path, **kwargs)
        kinds = leaked(response, victim)
        legit = any(resource.startswith(a) for a in allowed)
        if (response.status_code < 300 or kinds) and not legit:
            breaches.append(f"{method} {path.replace(victim.ids.get('balanco') or '~', '{id}')} [{resource}] → HTTP {response.status_code}"
                            + (f", vazou {sorted(kinds)}" if kinds else ""))
        elif response.status_code >= 500 and response.status_code != 503:
            unclear.append(f"{method} {path} → HTTP {response.status_code}")
    return breaches, unclear


def api_routes():
    from backend.mvp.app import app
    found = []

    def walk(routes):
        for route in routes:
            if hasattr(route, "original_router"):
                walk(route.original_router.routes)
            elif hasattr(route, "endpoint") and route.path.startswith("/api"):
                for method in route.methods:
                    found.append((method, route.path))
    walk(app.router.routes)
    return sorted(set(found))


EXTERNAL = ("/api/carteira/cliente/pncp", "/api/licitacoes/documentos", "/api/cnpj", "/api/licitacoes/atualizar")


def sweep(attacker, victims):
    """GET em toda listagem (rotas sem parâmetro) procurando segredos de outras contas."""
    found = {}
    for method, path in api_routes():
        if method != "GET" or "{" in path or path.startswith(EXTERNAL) or path.startswith("/api/gestao"):
            continue
        response = attacker.get(path)
        for victim in victims:
            kinds = leaked(response, victim)
            if kinds:
                found.setdefault(victim.username, set()).update(f"{k} em {path}" for k in kinds)
    return found


def still_intact(victim):
    problems = []
    if victim.ids.get("balanco"):
        r = victim.get(f"/api/balancos/{victim.ids['balanco']}")
        if r.status_code != 200 or "HACKEADO" in r.text or f"{victim.secret}-balanco" not in r.text:
            problems.append(f"análise de balanço (HTTP {r.status_code})")
    if victim.ids.get("nota"):
        r = victim.get(f"/api/notas/{victim.ids['nota']}")
        if r.status_code != 200 or "HACKEADO" in r.text:
            problems.append(f"nota explicativa (HTTP {r.status_code})")
    if victim.ids.get("sugestao"):
        r = victim.get(f"/api/sugestoes/{victim.ids['sugestao']}")
        if r.status_code != 200 or "HACKEADO" in r.text:
            problems.append(f"sugestão (HTTP {r.status_code})")
    if victim.ids.get("rotina"):
        r = victim.get(f"/api/rotinas/itens/{victim.ids['rotina']}")
        if r.status_code != 200 or "HACKEADO" in r.text:
            problems.append(f"rotina (HTTP {r.status_code})")
    for kind, path in (("modelo", "/api/notas-modelos/{}"), ("execucao", None)):
        if victim.ids.get(kind) and path:
            r = victim.get(path.format(victim.ids[kind]))
            if r.status_code != 200 or "HACKEADO" in r.text:
                problems.append(f"{kind} (HTTP {r.status_code})")
    if victim.ids.get("execucao") and victim.ids["execucao"] not in victim.get("/api/rotinas/execucoes").text:
        problems.append("execução de rotina sumiu")
    if hasattr(victim, "ibge"):
        r = victim.get(f"/api/perfil/carteiras/{victim.ibge}/anotacao")
        if "HACKEADO" in r.text:
            problems.append("anotação")
    return problems


def admin_surface(user):
    """Toda rota /api/gestao/* chamada por conta operacional precisa ser negada."""
    opened = []
    for method, path in api_routes():
        if not path.startswith("/api/gestao") or path.startswith("/api/gestao/visao-geral") and False:
            continue
        concrete = re.sub(r"\{[^}]+\}", ZERO, path)
        r = user.send(method, concrete, json={}) if method != "GET" else user.get(concrete)
        if r.status_code < 300 or r.status_code >= 500:
            opened.append(f"{method} {path} → {r.status_code}")
    return opened


# O que o próprio grupo pode ver por regra (compartilhado de propósito): avisos do grupo, modelos de nota do
# grupo e, para o líder, as execuções de rotina da equipe.
GROUP_SHARED = {"aviso", "modelo"}
LEAD_SHARED = GROUP_SHARED | {"execucao", "rotina", "passo"}


def name(user):
    return user.username.rsplit(".", 1)[0]


# ---------------------------------------------------------------------------------------------------------------
# Mudança de grupo e passagem de carteira (migração 0046): grupos próprios desta fase, para não depender do que
# as fases anteriores apagaram ou desativaram.
ROLES = {"lider": "team-lead", "contador": "accountant", "diretor": "finance-director"}


def people_in(admin, group, specs, first):
    made = {}
    for key, role, client in specs:
        user = User(f"{key}.{RUN}", role, group)
        admin_change(admin, {"operation": "create-account", "group_id": group, "username": user.username,
                             "name": user.username, "password": first, "role": ROLES[role]})
        if client:
            user.ibge, user.cnpj = client
            admin_change(admin, {"operation": "assign", "group_id": group, "username": user.username,
                                 "ibge": client[0], "cnpj": None})
        made[key.split(".")[1]] = user
    for user in made.values():
        user.login(first)
        r = user.send("POST", "/api/perfil/senha", json={"current_password": first, "new_password": PASSWORD})
        if r.status_code != 204:
            raise SystemExit(f"troca de senha {user.username}: HTTP {r.status_code} {r.text[:200]}")
        user.login(PASSWORD)
    return made


def roster(admin, group):
    return admin.get("/api/gestao", params={"group_id": group}).json()


def holds(user):
    """Municípios da carteira ativa da pessoa (pelo que a API dela devolve)."""
    r = user.get("/api/minhas-carteiras")
    return {c for c in re.findall(r'"(\d{7})"', r.text)} if r.status_code == 200 else {f"HTTP {r.status_code}"}


def own_view(user):
    """O que a própria pessoa ainda abre dos dados dela: tipo -> HTTP (ou 'sumiu')."""
    i, seen = user.ids, {}
    for kind, path in (("análise de balanço", f"/api/balancos/{i.get('balanco')}"), ("nota explicativa", f"/api/notas/{i.get('nota')}"),
                       ("sugestão", f"/api/sugestoes/{i.get('sugestao')}"), ("rotina pessoal", f"/api/rotinas/itens/{i.get('rotina')}"),
                       ("anotação", f"/api/perfil/carteiras/{user.ibge}/anotacao")):
        r = user.get(path)
        seen[kind] = r.status_code if r.status_code != 200 or user.secret in r.text else "200 sem o conteúdo"
    runs = user.get("/api/rotinas/execucoes")
    seen["execução de rotina"] = 200 if i.get("execucao") and i["execucao"] in runs.text else f"sumiu (HTTP {runs.status_code})"
    for kind, path, key in (("análises (lista)", "/api/balancos", "balanco"), ("notas (lista)", "/api/notas", "nota"),
                            ("sugestões (lista)", "/api/sugestoes", "sugestao")):
        r = user.get(path)
        seen[kind] = 200 if str(i.get(key)) in r.text else f"sem o item (HTTP {r.status_code})"
    return seen


PERSONAL = ("análise", "arquivo do balanço", "nota explicativa", "sugestão", "anexo", "anotação", "rotina pessoal", "solicitação")


def split_breaches(breaches):
    worst = [b for b in breaches if any(f"[{p}" in b for p in PERSONAL)]
    return worst, [b for b in breaches if b not in worst]


def short(breaches):
    return "; ".join(b.split(" → ")[0].split(" [")[1].rstrip("]") + " (" + b.split(" ")[0] + ")" for b in breaches[:12])


BELL = []


def bell(found):
    """Avisos que a pessoa já recebeu no sino ficam lá (são entregues na hora); o resto do achado segue."""
    rest = {}
    for who, items in found.items():
        for item in items:
            if item == "aviso em /api/alertas":
                BELL.append(who)
            else:
                rest.setdefault(who, set()).add(item)
    return rest


def moves(admin, director):
    print("\n— Mudança de grupo e passagem de carteira —")
    first = "Tmp-" + secrets.token_urlsafe(10)
    gname, dname = f"Gama {RUN}", f"Delta {RUN}"
    for group in (gname, dname):
        admin_change(admin, {"operation": "create-group", "name": group})
    gg, dd, board = group_id(admin, gname), group_id(admin, dname), group_id(admin, "directorate")
    for ibge, cnpj in (("2111300", "07000000000101"), ("2105302", "07000000000202")):
        admin_change(admin, {"operation": "create-municipality", "group_id": gg, "ibge": ibge, "name": "x"})
        operator("entity", tenant=gg, ibge=ibge, cnpj=cnpj, name=f"Entidade {ibge}")
    admin_change(admin, {"operation": "create-municipality", "group_id": dd, "ibge": "2103000", "name": "x"})
    operator("entity", tenant=dd, ibge="2103000", cnpj="07000000000303", name="Entidade 2103000")
    g = people_in(admin, gg, [("gama.lider", "lider", None), ("gama.dani", "contador", ("2111300", None)),
                              ("gama.eva", "contador", ("2105302", None)), ("gama.inativo", "contador", None)], first)
    d = people_in(admin, dd, [("delta.lider", "lider", None), ("delta.fabi", "contador", ("2103000", None))], first)
    lead_g, dani, eva, idle, lead_d, fabi = g["lider"], g["dani"], g["eva"], g["inativo"], d["lider"], d["fabi"]
    admin_change(admin, {"operation": "disable-account", "group_id": gg, "username": idle.username})
    for victim, peer in ((dani, eva), (eva, None), (fabi, None), (lead_g, None)):
        problems = seed(victim, peer)
        record("M00", "Mudanças", f"Dados de teste de {name(victim)} criados", not problems, "; ".join(problems), "info", warn=True)
    a_dani = next(a["id"] for a in roster(admin, gg)["assignments"] if a["username"] == dani.username)
    a_fabi = next(a["id"] for a in roster(admin, dd)["assignments"] if a["username"] == fabi.username)
    before = {"gama": json.dumps(roster(admin, gg), sort_keys=True), "delta": json.dumps(roster(admin, dd), sort_keys=True)}

    ops = {
        "rename-group": {"operation": "rename-group", "group_id": gg, "name": f"HACKEADO {RUN}"},
        "delete-group": {"operation": "delete-group", "group_id": dd, "confirm_name": dname},
        "transfer-portfolio": {"operation": "transfer-portfolio", "group_id": gg, "username": dani.username, "to_username": eva.username},
        "move-member": {"operation": "move-member", "group_id": dd, "username": fabi.username, "destination_group_id": gg, "lead": True},
    }
    for user in (lead_g, dani, lead_d, director):
        opened = [f"{op} → {r.status_code}" for op, body in ops.items()
                  if (r := user.send("POST", "/api/gestao", json=body)).status_code < 400 or r.status_code >= 500]
        record("M01", "Mudanças", f"{name(user)} não renomeia/exclui grupo, não passa carteira nem muda ninguém de grupo",
               not opened, "; ".join(opened), "critica")
    bare = httpx.Client(base_url=BASE, headers={"Host": HOST}, timeout=60, cookies=admin.client.cookies)
    no_csrf = bare.post("/api/gestao", json=ops["move-member"], headers=ORIGIN)
    no_origin = bare.post("/api/gestao", json=ops["move-member"], headers={"X-NAAP-Session": admin.browser})
    tunnel = httpx.Client(base_url=BASE, headers={"Host": "monitor.audit.invalid"}, timeout=60, cookies=admin.client.cookies)
    via_tunnel = tunnel.post("/api/gestao", json=ops["move-member"],
                             headers={"Origin": "https://monitor.audit.invalid", "X-NAAP-Session": admin.browser})
    still_delta = any(u["username"] == fabi.username for u in roster(admin, dd)["users"])
    record("M02", "Mudanças", "Mudar de grupo exige cabeçalho da sessão, origem própria e acesso local (sem Access, túnel nega)",
           all(400 <= r.status_code < 500 for r in (no_csrf, no_origin, via_tunnel)) and still_delta,
           f"sem X-NAAP-Session {no_csrf.status_code}, sem Origin {no_origin.status_code}, pelo túnel {via_tunnel.status_code}", "alta")

    edge = [
        ("transferir para pessoa de outro grupo", {**ops["transfer-portfolio"], "to_username": fabi.username}),
        ("transferir para si mesma", {**ops["transfer-portfolio"], "to_username": dani.username}),
        ("transferir para o administrador", {**ops["transfer-portfolio"], "to_username": "admin.demo"}),
        ("transferir para conta desativada", {**ops["transfer-portfolio"], "to_username": idle.username}),
        ("transferir citando o grupo errado", {**ops["transfer-portfolio"], "group_id": dd}),
        ("transferir atribuição de outro grupo pelo ID", {**ops["transfer-portfolio"], "username": eva.username,
                                                          "to_username": dani.username, "assignment_ids": [a_fabi]}),
        ("mudar para a Diretoria", {"operation": "move-member", "group_id": gg, "username": dani.username, "destination_group_id": board}),
        ("mudar para o mesmo grupo", {"operation": "move-member", "group_id": gg, "username": dani.username, "destination_group_id": gg}),
        ("mudar citando o grupo de origem errado", {"operation": "move-member", "group_id": dd, "username": dani.username, "destination_group_id": gg}),
        ("mudar com sucessor de outro grupo", {"operation": "move-member", "group_id": gg, "username": dani.username,
                                               "destination_group_id": dd, "successor": fabi.username}),
        ("mudar com sucessor desativado", {"operation": "move-member", "group_id": gg, "username": dani.username,
                                           "destination_group_id": dd, "successor": idle.username}),
        ("mudar o administrador de grupo", {"operation": "move-member", "group_id": gg, "username": "admin.demo", "destination_group_id": dd}),
        ("excluir grupo com pessoas", {"operation": "delete-group", "group_id": gg, "confirm_name": gname}),
        ("excluir grupo com nome errado", {"operation": "delete-group", "group_id": gg, "confirm_name": dname}),
        ("excluir a Diretoria", {"operation": "delete-group", "group_id": board, "confirm_name": "Diretoria"}),
        ("renomear para nome já usado (maiúsculas)", {"operation": "rename-group", "group_id": gg, "name": dname.upper()}),
        ("renomear a Diretoria", {"operation": "rename-group", "group_id": board, "name": f"Dir {RUN}"}),
    ]
    accepted, crashed = [], []
    for label, body in edge:
        r = admin.send("POST", "/api/gestao", json=body)
        (accepted if r.status_code < 300 else crashed if r.status_code >= 500 else []).append(f"{label} → {r.status_code}")
    after = {"gama": json.dumps(roster(admin, gg), sort_keys=True), "delta": json.dumps(roster(admin, dd), sort_keys=True)}
    record("M03", "Mudanças", f"Gestão recusa os {len(edge)} casos inválidos e nada muda nos grupos",
           not accepted and before == after, "; ".join(accepted) or ("grupos mudaram mesmo com recusa" if before != after else ""), "alta")
    if crashed:
        record("M03e", "Robustez", "Casos inválidos não derrubam a API (erro 500)", False, "; ".join(crashed), "media")
    odd = admin.send("POST", "/api/gestao", json={"operation": "rename-group", "group_id": gg, "name": '<img src=x onerror=alert(1)>'})
    shown = json.dumps(admin.get("/api/gestao").json())
    admin_change(admin, {"operation": "rename-group", "group_id": gg, "name": gname}, expect=(204, 422))
    record("M04", "Mudanças", "Nome de grupo com HTML volta como texto puro (a tela escapa)",
           odd.status_code >= 400 or "<img" in shown, f"HTTP {odd.status_code}", "baixa", warn=True)

    # Passagem de carteira dentro do grupo: Eva recebe o cliente, não os documentos da Dani.
    admin_change(admin, ops["transfer-portfolio"])
    got, lost = holds(eva), holds(dani)
    record("T01", "Carteira", "Transferência passa o cliente para quem assume e tira de quem entrega",
           "2111300" in got and "2111300" not in lost, f"Eva: {sorted(got)}; Dani: {sorted(lost)}", "alta")
    breaches, _ = run_attacks(dani, eva, ("modelo de nota", "aviso", "anotação"), skip=("painel", "alertas", "carteira"))
    note = eva.get(f"/api/perfil/carteiras/{dani.ibge}/anotacao")
    found = sweep(eva, [dani])
    extra = [x for x in found.get(dani.username, ()) if x.split(" em ")[0] not in GROUP_SHARED | {"pedido"}]
    record("T02", "Carteira", "Quem assume a carteira não vê análises, notas, anotações, sugestões nem rotinas de quem saiu",
           not breaches and dani.secret not in note.text and not extra,
           "; ".join(breaches[:8] + extra[:6] + (["anotação da Dani aparece para a Eva"] if dani.secret in note.text else [])), "critica")
    eva.send("PUT", f"/api/perfil/carteiras/{dani.ibge}/anotacao", json={"content": "HACKEADO", "revision": 1})
    view = own_view(dani)
    record("T03", "Carteira", "Quem entregou a carteira continua com os próprios documentos",
           all(v == 200 for v in view.values()),
           "; ".join(f"{k}: {v}" for k, v in view.items()), "media")
    admin_change(admin, {**ops["transfer-portfolio"], "username": eva.username, "to_username": dani.username,
                         "assignment_ids": [next(a["id"] for a in roster(admin, gg)["assignments"]
                                                 if a["username"] == eva.username and a["ibge"] == dani.ibge)]})
    got, back = holds(eva), holds(dani)
    record("T04", "Carteira", "Transferência parcial devolve só o cliente escolhido",
           "2111300" in back and "2111300" not in got and "2105302" in got, f"Eva: {sorted(got)}; Dani: {sorted(back)}", "media")
    r = dani.get(f"/api/perfil/carteiras/{dani.ibge}/anotacao")
    record("T05", "Carteira", "Anotação da Dani sobrevive à ida e volta e ninguém a sobrescreveu",
           dani.secret in r.text and "HACKEADO" not in r.text, f"HTTP {r.status_code}", "alta")

    # Mudança de grupo: Dani vai de Gama para Delta e a Eva assume a carteira.
    old_session = dani.client.cookies.get("naap_session")
    admin_change(admin, {"operation": "move-member", "group_id": gg, "username": dani.username, "destination_group_id": dd,
                         "successor": eva.username, "lead": False})
    dani.group = dd
    alive = dani.get("/api/sessao")
    record("X01", "Mudança de grupo", "Sessão aberta antes da mudança (comportamento)", True,
           f"/api/sessao → HTTP {alive.status_code}", "info")
    if alive.status_code == 401:
        dani.login(PASSWORD)
    left_behind = bell(sweep(dani, [lead_g, eva]))
    record("X02", "Mudança de grupo", "Na sessão que já estava aberta, quem mudou não vê mais nada do grupo antigo",
           not left_behind and not ({"2111300", "2105302"} & holds(dani)),
           "; ".join("; ".join(sorted(v)[:6]) for v in left_behind.values()) + f" carteira: {sorted(holds(dani))}", "critica")
    if old_session:
        dani.login(PASSWORD)
        left_behind = bell(sweep(dani, [lead_g, eva]))
        record("X03", "Mudança de grupo", "Em login novo, também nada do grupo antigo",
               not left_behind, "; ".join("; ".join(sorted(v)[:6]) for v in left_behind.values()), "critica")
    for attacker, label in ((eva, "colega que assumiu a carteira"), (lead_g, "líder do grupo antigo")):
        # Eva assumiu o cliente e o líder vê a carteira do grupo: painel, alertas e anotação própria são legítimos.
        breaches, _ = run_attacks(dani, attacker, ("modelo de nota", "aviso", "painel do cliente", "alertas do cliente", "anotação"),
                                  skip=("carteira",) if attacker is eva else ())
        found = sweep(attacker, [dani])
        extra = [x for x in found.get(dani.username, ()) if x.split(" em ")[0] not in GROUP_SHARED | {"pedido"}]
        note = attacker.get(f"/api/perfil/carteiras/{dani.ibge}/anotacao")
        record("X04", "Mudança de grupo", f"{label.capitalize()} ({name(attacker)}) perde acesso aos dados de quem saiu",
               not breaches and not extra and dani.secret not in note.text,
               "; ".join(breaches[:8] + extra[:6] + (["anotação"] if dani.secret in note.text else [])), "critica")
    breaches, _ = run_attacks(dani, fabi, ())
    found = sweep(fabi, [dani])
    record("X05", "Mudança de grupo", "Contadora do grupo novo (fabi) não vê nada de quem chegou",
           not breaches and not found, "; ".join(breaches[:8] + sorted(found.get(dani.username, ()))[:6]), "critica")
    view = own_view(dani)
    record("X06", "Mudança de grupo", "Quem mudou de grupo leva os próprios dados (regra: cada perfil preserva os seus)",
           all(v == 200 for v in view.values()), "; ".join(f"{k}: {v}" for k, v in view.items()), "media")
    # Anotação de cliente que saiu da carteira: a dona lê (lista "guardadas"), não edita; ninguém mais a vê.
    kept = dani.get("/api/perfil/carteiras/anotacoes-guardadas")
    edit = dani.send("PUT", f"/api/perfil/carteiras/{dani.ibge}/anotacao", json={"content": "HACKEADO", "revision": 1})
    others = [name(u) for u in (eva, lead_g, lead_d, fabi) if dani.secret in u.get("/api/perfil/carteiras/anotacoes-guardadas").text]
    record("X06b", "Mudança de grupo", "Anotação do cliente que ficou para trás: a dona lê e não edita; mais ninguém a vê",
           kept.status_code == 200 and dani.secret in kept.text and edit.status_code == 404 and not others,
           f"guardadas HTTP {kept.status_code}; editar HTTP {edit.status_code}; vista por: {', '.join(others) or 'ninguém'}", "alta")
    archived = roster(admin, dd).get("archived", {})
    in_d = holds(fabi) | holds(lead_d)
    team = lead_d.get("/api/perfil/equipe").text
    record("X07", "Mudança de grupo", "Clientes que vieram com os documentos entram arquivados no grupo novo e fora das carteiras",
           "2111300" in json.dumps(archived) and "2111300" not in in_d and "2111300" not in team,
           f"arquivados no Delta: {json.dumps(archived)[:160]}; carteiras Delta: {sorted(in_d)}", "alta")
    worst, rest = split_breaches(run_attacks(dani, lead_d)[0])
    record("X08", "Mudança de grupo", "Líder do grupo novo não lê documentos pessoais de quem chegou", not worst, short(worst), "critica")
    record("X09", "Mudança de grupo", "O que o líder novo consegue (mesma regra de liderança da P05)", not rest, short(rest), "media", warn=True)

    if BELL:
        record("X02b", "Mudança de grupo", "Sino de quem mudou não guarda avisos do grupo antigo",
               False, f"{len(BELL)} aviso(s) antigos continuam em /api/alertas", "media")

    # Mudança como líder e sem sucessor: a carteira fica no grupo antigo sem responsável.
    admin_change(admin, {"operation": "move-member", "group_id": gg, "username": eva.username, "destination_group_id": dd, "lead": True})
    eva.group = dd
    me = eva.get("/api/sessao")
    record("X10", "Mudança de grupo", "Quem muda como líder sai sem carteira e vira líder no grupo novo",
           not ({"2111300", "2105302"} & holds(eva)), f"carteira: {sorted(holds(eva))}; sessão HTTP {me.status_code}", "alta")
    worst, _ = split_breaches(run_attacks(fabi, eva)[0])
    found = sweep(eva, [fabi, dani])
    personal = [x for v in found.values() for x in v if x.split(" em ")[0] not in LEAD_SHARED | {"pedido"}]
    record("X11", "Mudança de grupo", "Ex-contadora promovida a líder não lê documentos pessoais da nova equipe",
           not worst and not personal, short(worst) + "; ".join(personal[:6]), "critica")
    orphan = roster(admin, gg)["assignments"]
    record("X12", "Mudança de grupo", "Carteira de quem saiu sem sucessor fica sem responsável no grupo antigo",
           not any(a["username"] in (eva.username, dani.username) for a in orphan), f"atribuições Gama: {len(orphan)}", "media")

    # Exclusão de grupo vazio.
    empty = f"Vazio {RUN}"
    admin_change(admin, {"operation": "create-group", "name": empty})
    eg = group_id(admin, empty)
    r = admin.send("POST", "/api/gestao", json={"operation": "delete-group", "group_id": eg, "confirm_name": empty.lower()})
    again = admin.send("POST", "/api/gestao", json={"operation": "create-municipality", "group_id": eg, "ibge": "2111300", "name": "x"})
    record("X13", "Mudança de grupo", "Grupo vazio é excluído e o ID antigo não serve para mais nada",
           r.status_code == 204 and again.status_code >= 400, f"excluir {r.status_code}; usar ID depois {again.status_code}", "media")


def main():
    admin, by = setup()
    lead_a, ana, bruno, lead_b, carla, director = (by[k] for k in ("alfa_lider", "ana", "bruno", "beta_lider", "carla", "hugo"))
    everyone = [lead_a, ana, bruno, lead_b, carla, director]
    print(f"Cópia local · rodada {RUN} · 2 grupos, 2 líderes, 3 contadores, 1 diretor\n")
    for victim, peer in ((ana, bruno), (carla, None), (lead_a, None), (bruno, None)):
        problems = seed(victim, peer)
        record("S00", "Preparação", f"Dados de teste de {name(victim)} criados", not problems, "; ".join(problems), "info", warn=True)
    victims = (ana, bruno, carla, lead_a)

    # 1. Varredura de todas as listagens antes de qualquer ataque destrutivo.
    shared_seen = []
    for attacker in everyone:
        found = sweep(attacker, [v for v in victims if v is not attacker])
        bad = {}
        for victim_name, kinds in found.items():
            victim = next(v for v in victims if v.username == victim_name)
            same = victim.group == attacker.group
            allowed = (LEAD_SHARED if attacker.role == "lider" else GROUP_SHARED) if same else set()
            if getattr(victim, "peer", None) is attacker:
                allowed = allowed | {"pedido"}
            for item in sorted(kinds):
                (shared_seen if item.split(" em ")[0] in allowed else bad.setdefault(name(victim), [])).append(
                    f"{name(attacker)} vê {item} de {name(victim)}")
        record("L01", "Listagens", f"Listagens de {name(attacker)} sem dados de outras contas", not bad,
               "; ".join("; ".join(v[:6]) for v in bad.values()), "critica")
    record("L02", "Listagens", "Compartilhado dentro do grupo por regra (conferir se é o desejado)", not shared_seen,
           "; ".join(sorted(set(x.split(" em ")[0] + " " + x.split(" de ")[-1] for x in shared_seen))[:12]) if shared_seen else "",
           "info", warn=True)

    # 2. Ataques diretos por ID.
    matrix = [
        ("I01", ana, bruno, GROUP_SHARED, "Colega do mesmo grupo"),
        ("I02", ana, carla, (), "Contador de outro grupo"),
        ("I03", ana, lead_b, (), "Líder de outro grupo"),
        ("I04", ana, director, ("painel do cliente", "alertas do cliente"), "Diretor financeiro"),
        ("I05", carla, ana, (), "Contadora do grupo Alfa contra o grupo Beta"),
        ("I06", carla, lead_a, (), "Líder Alfa contra o grupo Beta"),
        ("I07", lead_a, ana, GROUP_SHARED, "Contadora contra dados do próprio líder"),
        ("I08", bruno, ana, GROUP_SHARED, "Contadora contra o colega"),
    ]
    allowed_alias = {"modelo": "modelo de nota", "aviso": "aviso"}
    for id, victim, attacker, allowed, label in matrix:
        allowed = tuple(allowed_alias.get(a, a) for a in allowed)
        breaches, unclear = run_attacks(victim, attacker, allowed)
        record(id, "IDOR", f"{label} ({name(attacker)}) não lê, altera nem apaga dados de {name(victim)} "
               f"({len(attacks(victim))} ataques)", not breaches, "; ".join(breaches[:12]), "critica")
        if unclear:
            record(id + "e", "Robustez", f"{label}: nenhum ataque derruba a API (erro 500)", False, "; ".join(unclear[:8]), "media")
    for victim in victims:
        broken = still_intact(victim)
        record("I09", "Integridade", f"Dados de {name(victim)} intactos depois dos ataques", not broken, ", ".join(broken), "critica")

    # 3. Gestão fechada para contas operacionais.
    for user in everyone:
        opened = admin_surface(user)
        record("G01", "Gestão", f"{name(user)} não abre nenhuma rota da Gestão", not opened, "; ".join(opened[:10]), "critica")

    # 4. Regras de papel.
    r = lead_a.send("POST", "/api/rotinas/execucoes", json={"routine": lead_a.ids.get("rotina") or ZERO, "usernames": [carla.username]})
    record("P01", "Papéis", "Líder não atribui rotina a pessoa de outro grupo", r.status_code >= 400, f"HTTP {r.status_code}", "alta")
    r = ana.send("POST", "/api/rotinas/execucoes", json={"routine": ana.ids.get("rotina") or ZERO, "usernames": [bruno.username]})
    record("P02", "Papéis", "Contador não atribui rotina a colega (só líder)", r.status_code >= 400, f"HTTP {r.status_code}", "media")
    r = director.get("/api/balancos")
    record("P03", "Papéis", "Diretor não lista análises de balanço de ninguém", ana.secret not in r.text and carla.secret not in r.text,
           f"HTTP {r.status_code}", "critica")
    panel = lead_a.get("/api/carteira/cliente", params={"ibge": ana.ibge})
    note = lead_a.get(f"/api/perfil/carteiras/{ana.ibge}/anotacao")
    team = lead_a.get("/api/perfil/equipe").text
    record("P04", "Papéis", "Líder abre a carteira completa do próprio grupo (regra informada pelo usuário)",
           panel.status_code == 200, f"painel do cliente da Ana: HTTP {panel.status_code}; anotação: HTTP {note.status_code}; "
           f"cliente da Ana aparece em Minha equipe: {'São Luís' in team or ana.ibge in team}", "media", warn=True)

    # 5. Ações que só o líder do próprio grupo consegue (conferir com a regra).
    breaches, _ = run_attacks(ana, lead_a, ("painel do cliente",))
    record("P05", "Liderança", "O que o líder do grupo consegue fazer nos dados pessoais da contadora", not breaches,
           "; ".join(b.split(" → ")[0].split(" [")[1].rstrip("]") + " (" + b.split(" ")[0] + ")" for b in breaches[:12]), "media", warn=True)

    # 6. Senha provisória e conta desativada.
    temp = "Tmp-" + secrets.token_urlsafe(10)
    fresh = User(f"alfa.novo.{RUN}", "contador", ana.group)
    admin_change(admin, {"operation": "create-account", "group_id": ana.group, "username": fresh.username, "name": "Novo",
                         "password": temp, "role": "accountant"})
    fresh.login(temp)
    r = fresh.get("/api/solicitacoes")
    record("A01", "Autenticação", "Conta com senha provisória não usa a API antes de trocar", r.status_code in (401, 403),
           f"HTTP {r.status_code}", "media")
    admin_change(admin, {"operation": "disable-account", "group_id": bruno.group, "username": bruno.username})
    r = bruno.get("/api/minhas-carteiras")
    record("A02", "Autenticação", "Conta desativada perde a sessão na hora", r.status_code == 401, f"HTTP {r.status_code}", "alta")

    # 7. Mudança de grupo e passagem de carteira (migração 0046).
    moves(admin, director)

    WORK.mkdir(parents=True, exist_ok=True)
    out = WORK / "isolamento.json"
    out.write_text(json.dumps(results, ensure_ascii=False, indent=2))
    failures = [x for x in results if x["status"] == "falha"]
    print(f"\nResumo: {sum(x['status'] == 'ok' for x in results)} ok · {len(failures)} falhas · "
          f"{sum(x['status'] == 'alerta' for x in results)} alertas · relatório {out}")
    sys.exit(1 if failures else 0)


if __name__ == "__main__":
    main()
