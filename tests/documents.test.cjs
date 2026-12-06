"use strict";

const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");

const script = readFileSync(join(__dirname, "../frontend/mvp/dashboard.js"), "utf8");
const publication = { id: "01597627000134-1-000048/2026", cnpj: "01597627000134", title: "Publicação de teste",
  source_url: "https://pncp.gov.br/api/consulta/v1/orgaos/01597627000134/compras/2026/48" };

function dashboard(reply) {
  function node() {
    return {
      children: [], events: {}, classList: { add() {}, remove() {}, toggle() {} },
      addEventListener(name, listener) { this.events[name] = listener; },
      append(...children) { this.children.push(...children); },
      replaceChildren(...children) { this.children = children; },
      setAttribute() {}, add() {}, showModal() {},
    };
  }
  const elements = new Map();
  function getElementById(id) {
    if (!elements.has(id)) elements.set(id, node());
    return elements.get(id);
  }
  getElementById("search-form").elements = { start: {}, end: {} };
  const window = { naapNavigation() {}, async naapRequest(path, options) {
    if (path.startsWith("/api/licitacoes/documentos?")) return reply(path, options);
    return { result: null };
  } };
  const context = vm.createContext({ window, document: { getElementById, createElement: node }, AbortController,
    URL, URLSearchParams, Option: function Option() {}, FormData: class Fields { get() { return ""; } } });
  vm.runInContext(script, context);
  return { show: context.showDetails, button: getElementById("detail-documents-load"),
    status: getElementById("detail-documents-status"), list: getElementById("detail-documents") };
}

test("liga os documentos à contratação correta, inclusive numa consulta salva", async () => {
  const link = "https://pncp.gov.br/api/pncp/v1/orgaos/01597627000134/compras/2026/48/arquivos/1";
  const view = dashboard((path) => {
    assert.equal(new URL(path, "http://localhost").searchParams.get("control"), publication.id);
    return { documents: [{ number: 1, title: "Edital", source_url: link }] };
  });
  view.show({ ...publication, source_url: publication.source_url.replace("/48", "/47") });
  assert.equal(view.button.disabled, true);
  assert.match(view.status.textContent, /indisponível/);
  view.show(publication);
  assert.equal(view.button.disabled, false);
  await view.button.events.click();
  assert.equal(view.list.children[0].children[0].href, link);
  assert.equal(view.status.textContent, "1 documento encontrado.");
});

test("mostra indisponibilidade, permite nova tentativa e informa a lista vazia", async () => {
  let responses = 0;
  const view = dashboard(() => {
    if (responses++ === 0) throw new Error("Fonte indisponível");
    return { documents: [] };
  });
  view.show(publication);
  await view.button.events.click();
  assert.equal(view.button.disabled, false);
  assert.equal(view.status.textContent, "Fonte indisponível");
  await view.button.events.click();
  assert.equal(view.list.hidden, true);
  assert.match(view.status.textContent, /Nenhum documento/);
});
