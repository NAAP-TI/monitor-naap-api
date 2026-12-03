"use strict";

(() => {
  const signOut = document.getElementById("sign-out");
  const status = document.getElementById("session-status");
  let sessionId;

  function leave() {
    document.body.classList.add("session-check");
    location.replace("/");
  }

  async function request(path, options) {
    const response = await fetch(path, options);
    if (response.status === 401) leave();
    if (response.headers.has("X-NAAP-Session-Changed")) leave();
    if (response.status === 204) return null;
    const data = await response.json();
    if (!response.ok) {
      const detail = Array.isArray(data.detail) ? data.detail[0]?.msg : data.detail;
      const error = new Error(detail || "Verifique os dados informados.");
      error.status = response.status;
      throw error;
    }
    return data;
  }

  async function verify() {
    try {
      const session = await request("/api/sessao");
      if (sessionId && session.id !== sessionId) {
        document.body.classList.add("session-check");
        location.replace("/perfil");
        return;
      }
      sessionId = session.id;
      document.body.classList.remove("session-check");
    } catch (error) {
      status.textContent = error.message;
    }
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
    if (document.visibilityState === "visible") verify();
  });
  window.addEventListener("storage", (event) => { if (event.key === "naap-session-change") leave(); });
  const initialCheck = verify();
  window.naapRequest = async (path, options) => {
    await initialCheck;
    if (!sessionId) throw new Error("Verifique sua sessão e recarregue a página.");
    return request(path, { ...options, headers: { ...options?.headers, "X-NAAP-Session": sessionId } });
  };
})();
