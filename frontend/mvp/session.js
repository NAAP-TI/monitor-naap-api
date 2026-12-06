"use strict";

(() => {
  const signOut = document.getElementById("sign-out");
  const status = document.getElementById("session-status");
  let sessionId;
  let sessionReady = false;
  let verification;

  function leave() {
    document.body.classList.add("session-check");
    location.replace("/");
  }

  async function request(path, options) {
    let response;
    try {
      response = await fetch(path, options);
    } catch {
      throw new Error("Falha de conexão. Verifique a rede e tente novamente.");
    }
    if (response.status === 401) leave();
    if (response.headers.has("X-NAAP-Session-Changed")) leave();
    if (response.status === 204) return null;
    const data = await response.json().catch(() => null);
    if (!response.ok) {
      const detail = Array.isArray(data?.detail) ? data.detail[0]?.msg : data?.detail;
      const fallback = response.status >= 500 ? "O serviço está temporariamente indisponível. Tente novamente." : "Verifique os dados informados.";
      const error = new Error(typeof detail === "string" ? detail : fallback);
      error.status = response.status;
      throw error;
    }
    if (data === null) throw new Error("O serviço retornou uma resposta inesperada. Tente novamente.");
    return data;
  }

  async function verify() {
    sessionReady = false;
    try {
      const session = await request("/api/sessao");
      if (sessionId && session.id !== sessionId) {
        document.body.classList.add("session-check");
        location.replace("/");
        return;
      }
      sessionId = session.id;
      sessionReady = true;
      status.textContent = "";
      document.body.classList.remove("session-check");
    } catch (error) {
      status.textContent = error.message;
    }
  }

  function checkSession() {
    verification ??= verify().finally(() => { verification = null; });
    return verification;
  }

  signOut.addEventListener("click", async () => {
    signOut.disabled = true;
    try {
      await window.naapRequest("/api/sessao", { method: "DELETE" });
      try { localStorage.setItem("naap-session-change", crypto.randomUUID()); } catch { /* Session is closed. */ }
      leave();
    } catch (error) {
      status.textContent = error.message;
      signOut.disabled = false;
    }
  });
  window.addEventListener("pagehide", () => document.body.classList.add("session-check"));
  window.addEventListener("pageshow", (event) => { if (event.persisted) location.reload(); });
  document.addEventListener("visibilitychange", () => {
    document.body.classList.add("session-check");
    if (document.visibilityState === "visible") checkSession();
  });
  window.addEventListener("storage", (event) => { if (event.key === "naap-session-change") leave(); });
  checkSession();
  window.naapRequest = async (path, options) => {
    if (!sessionReady) await checkSession();
    if (!sessionReady) throw new Error("Não foi possível verificar sua sessão. Tente novamente.");
    return request(path, { ...options, headers: { ...options?.headers, "X-NAAP-Session": sessionId } });
  };
})();
