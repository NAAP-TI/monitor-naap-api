"use strict";

const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { test } = require("node:test");
const vm = require("node:vm");

const script = readFileSync(join(__dirname, "../frontend/mvp/session.js"), "utf8");

test("revalida a sessão após falha transitória e trata resposta não JSON", async () => {
  const calls = [];
  const status = { textContent: "" };
  const window = { addEventListener() {} };
  const document = {
    getElementById: (id) => id === "session-status" ? status : { addEventListener() {} },
    body: { classList: { add() {}, remove() {} } },
    addEventListener() {},
  };
  const responses = [
    () => new Response("indisponível", { status: 503 }),
    () => Response.json({ id: "sessao-local" }),
    () => Response.json({ municipalities: [] }),
    () => new Response("<html>proxy</html>", { status: 502 }),
  ];
  vm.runInNewContext(script, {
    document, window,
    fetch(path, options) {
      calls.push([path, options?.headers?.["X-NAAP-Session"]]);
      return Promise.resolve(responses.shift()());
    },
  });

  await assert.rejects(window.naapRequest("/api/minhas-carteiras"), /verificar sua sessão/);
  assert.deepEqual(await window.naapRequest("/api/minhas-carteiras"), { municipalities: [] });
  assert.deepEqual(calls.slice(0, 3), [
    ["/api/sessao", undefined],
    ["/api/sessao", undefined],
    ["/api/minhas-carteiras", "sessao-local"],
  ]);
  assert.equal(status.textContent, "");
  await assert.rejects(window.naapRequest("/api/minhas-carteiras"), {
    message: "O serviço está temporariamente indisponível. Tente novamente.",
    status: 502,
  });
});
