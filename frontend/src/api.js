// Cliente HTTP da SPA. Mantém o identificador de sessão do navegador exigido pelo backend
// (cabeçalho X-NAAP-Session) e traduz erros para mensagens prontas para a interface.

let sessionId = null;
let checking = null;
const listeners = new Set();

export class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

export function onSessionLost(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function lost() {
  sessionId = null;
  for (const listener of listeners) listener();
}

async function raw(path, options = {}) {
  let response;
  try {
    response = await fetch(path, { credentials: "same-origin", ...options });
  } catch (error) {
    if (error.name === "AbortError") throw error;
    throw new ApiError("Falha de conexão. Verifique a rede e tente novamente.", 0);
  }
  if (response.headers.has("X-NAAP-Session-Changed")) {
    lost();
    throw new ApiError("Sua sessão mudou em outra aba. Entre novamente.", 409);
  }
  if (response.status === 204) return null;
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 401) lost();
    const detail = Array.isArray(data?.detail) ? data.detail[0]?.msg : data?.detail;
    const fallback = response.status >= 500
      ? "O serviço está temporariamente indisponível. Tente novamente."
      : "Verifique os dados informados.";
    throw new ApiError(typeof detail === "string" ? detail.replace(/^Value error, /, "") : fallback, response.status);
  }
  return data;
}

export async function checkSession() {
  checking ??= raw("/api/sessao")
    .then((data) => { sessionId = data.id; return true; })
    .catch(() => { sessionId = null; return false; })
    .finally(() => { checking = null; });
  return checking;
}

export async function signIn(username, password) {
  await raw("/api/sessao", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
  });
  try { localStorage.setItem("naap-session-change", String(Date.now())); } catch { /* opcional */ }
  return checkSession();
}

export async function signOut() {
  try {
    await raw("/api/sessao", { method: "DELETE", headers: sessionId ? { "X-NAAP-Session": sessionId } : {} });
  } finally {
    try { localStorage.setItem("naap-session-change", String(Date.now())); } catch { /* opcional */ }
    sessionId = null;
  }
}

export async function api(path, { method = "GET", body, signal } = {}) {
  if (!sessionId && !(await checkSession())) {
    lost();
    throw new ApiError("Entre na sua conta para continuar.", 401);
  }
  const headers = { "X-NAAP-Session": sessionId };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  return raw(path, { method, headers, signal, body: body === undefined ? undefined : JSON.stringify(body) });
}

// Outra aba entrou ou saiu: esta aba volta para o login.
window.addEventListener("storage", (event) => {
  if (event.key === "naap-session-change") lost();
});
