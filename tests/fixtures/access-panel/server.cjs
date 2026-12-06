"use strict";

// Servidor de demonstração. Nenhuma autenticação real, persistência ou chamada ao PNCP.
const { createServer } = require("node:http");
const { readFile } = require("node:fs/promises");
const { join } = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");

const source = join(__dirname, "../../../frontend/mvp");
const groups = [
  { id: "10000000-0000-4000-8000-000000000001", name: "Grupo Litoral" },
  { id: "10000000-0000-4000-8000-000000000002", name: "Grupo Interior" },
];
const data = new Map([
  [groups[0].id, {
    users: [
      { username: "marina", name: "Marina Duarte", enabled: true },
      { username: "paulo", name: "Paulo Cruz", enabled: true },
      { username: "beatriz", name: "Beatriz Luz", enabled: true },
    ],
    municipalities: [{ ibge: "0000001", name: "Prefeitura de Vila Exemplo" }],
    entities: [{ ibge: "0000001", cnpj: "00000000000101", name: "Fundo de Educação de Vila Exemplo" }],
    assignments: [
      { id: "grant-1", username: "marina", ibge: "0000001", cnpj: null },
      { id: "grant-2", username: "marina", ibge: "0000001", cnpj: "00000000000101" },
    ],
  }],
  [groups[1].id, {
    users: [{ username: "joao", name: "João Freitas", enabled: false }],
    municipalities: [{ ibge: "0000002", name: "Município Serra Exemplo" }],
    entities: [],
    assignments: [{ id: "grant-3", username: "joao", ibge: "0000002", cnpj: null }],
  }],
]);
let granted = 3;

const pages = new Map([
  ["/gestao", "management.html"],
  ["/perfil", "portfolio.html"],
  ["/perfil/licitacoes", "index.html"],
  ["/administracao", "admin.html"],
]);

function reply(res, status, payload) {
  if (payload) res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.writeHead(status);
  res.end(payload ? JSON.stringify(payload) : undefined);
}

async function change(req, res) {
  let body = "";
  for await (const chunk of req) body += chunk;
  const payload = JSON.parse(body);
  const target = data.get(payload.group_id);
  if (!target) return reply(res, 403, { detail: "Grupo fora da fixture." });
  if (payload.operation === "revoke") {
    const index = target.assignments.findIndex(({ id }) => id === payload.assignment_id);
    if (index < 0) return reply(res, 409, { detail: "Concessão não disponível." });
    target.assignments.splice(index, 1);
  } else if (payload.operation === "assign") {
    const { username, ibge, cnpj } = payload;
    target.assignments.push({ id: "grant-" + ++granted, username, ibge, cnpj });
  } else {
    return reply(res, 422, { detail: "Operação fora da demonstração." });
  }
  reply(res, 204);
}

async function serve(req, res) {
  const url = new URL(req.url, "http://127.0.0.1");
  const { pathname, searchParams } = url;
  const cookies = (req.headers.cookie || "").split(";").map((cookie) => cookie.trim());
  const demo = cookies.includes("demo=member") ? "member" : cookies.includes("demo=none") ? "none" : "admin";
  const deny = demo !== "admin" && (pathname === "/gestao" || pathname === "/api/gestao");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Security-Policy", "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");

  const designFile = pathname === "/design/" ? "index.html"
    : /^\/design\/(assets\/[\w-]+\.(?:css|js)|NAAP-Monitor-Previa\.html)$/.exec(pathname)?.[1];
  if (designFile) {
    const types = { html: "text/html", css: "text/css", js: "text/javascript" };
    let body;
    try {
      body = await readFile(join(__dirname, "design", "dist", designFile));
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      return reply(res, 503, { detail: "Gere a prévia React com npm run build na pasta design." });
    }
    const portable = designFile === "NAAP-Monitor-Previa.html";
    if (portable) {
      res.setHeader("Content-Disposition", "attachment; filename=NAAP-Monitor-Previa.html");
    }
    res.setHeader("Content-Type", types[designFile.split(".").at(-1)] + "; charset=utf-8");
    return res.end(body);
  }
  if (pathname === "/demo" && ["admin", "member", "none", "error", "slow"].includes(searchParams.get("as"))) {
    const profile = searchParams.get("as");
    res.setHeader("Set-Cookie", "demo=" + profile + "; Path=/; SameSite=Strict; HttpOnly");
    res.writeHead(303, { Location: profile === "error" ? "/gestao" : "/" });
    return res.end();
  }
  if (deny || (pathname === "/api/sessao" && demo === "none")) {
    return reply(res, demo === "none" ? 401 : 403, { detail: "O perfil simulado não tem acesso a esta área." });
  }
  if (pathname === "/" && demo !== "none") {
    res.writeHead(303, { Location: demo === "admin" ? "/gestao" : "/perfil" });
    return res.end();
  }
  if (pathname === "/api/sessao") {
    if (req.method !== "DELETE") return reply(res, 200, { id: "fixture-" + demo });
    res.setHeader("Set-Cookie", "demo=none; Path=/; SameSite=Strict; HttpOnly");
    return reply(res, 204);
  }
  if (pathname === "/api/gestao") {
    if (cookies.includes("demo=error")) return reply(res, 503, { detail: "Diretório indisponível na simulação." });
    if (cookies.includes("demo=slow")) await delay(1800);
    if (req.method === "POST") return change(req, res);
    const id = searchParams.get("group_id");
    if (id && !data.has(id)) return reply(res, 403, { detail: "Grupo fora da fixture." });
    return reply(res, 200, id ? data.get(id) : groups);
  }
  if (pathname === "/api/minhas-carteiras") {
    return reply(res, 200, demo === "admin"
      ? { account: "Administração de teste", group: "Administração geral", municipalities: [], general_admin: true }
      : { account: "Marina Duarte", group: "Grupo Litoral", municipalities: [] });
  }
  if (pathname === "/api/perfil/notificacoes") return reply(res, 200, { publications: true, changes: false, deadlines: false });
  if (pathname === "/api/licitacoes") return reply(res, 200, { result: null });
  if (pathname === "/equipe-demo") {
    res.writeHead(303, { Location: "/design/#lider/equipe" });
    return res.end();
  }
  if (pathname === "/static/panels.js") {
    let bundle;
    try {
      bundle = await readFile(join(source, "react", "dist", "panels.js"));
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      return reply(res, 503, { detail: "Compile frontend/mvp/react para testar o portal na fixture." });
    }
    res.setHeader("Content-Type", "text/javascript; charset=utf-8");
    return res.end(bundle);
  }
  const file = pages.get(pathname) || (pathname === "/" ? "login.html" : /^\/static\/([a-z]+\.(?:css|js))$/.exec(pathname)?.[1]);
  if (!file) return reply(res, 404, { detail: "Página não disponível na fixture." });
  const types = { css: "text/css", html: "text/html", js: "text/javascript" };
  res.setHeader("Content-Type", types[file.split(".").at(-1)] + "; charset=utf-8");
  res.end(await readFile(join(source, file)));
}

createServer((req, res) => {
  serve(req, res).catch(() => reply(res, 500, { detail: "Falha na fixture local." }));
}).listen(8178, "127.0.0.1", () => {
  console.log("Fixture de acessos: http://127.0.0.1:8178/");
  console.log("Protótipo Minha equipe: http://127.0.0.1:8178/equipe-demo");
  console.log("Prévia da identidade visual: http://127.0.0.1:8178/design/");
});
