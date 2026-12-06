"use strict";

const form = document.getElementById("login-form");
const button = form.querySelector("button");
const status = document.getElementById("login-status");

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (button.disabled) return;
  button.disabled = true;
  status.classList.remove("error");
  status.textContent = "Entrando…";
  try {
    const response = await fetch("/api/sessao", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(Object.fromEntries(new FormData(form))),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => null);
      const fallback = response.status >= 500 ? "O serviço de login está indisponível. Tente novamente." : "Verifique os campos informados.";
      throw new Error(typeof error?.detail === "string" ? error.detail : fallback);
    }
    form.reset();
    try { localStorage.setItem("naap-session-change", crypto.randomUUID()); } catch { /* Session remains valid. */ }
    location.replace("/");
  } catch (error) {
    form.elements.password.value = "";
    status.classList.add("error");
    status.textContent = error instanceof TypeError ? "Falha de conexão. Verifique a rede e tente entrar novamente." : error.message;
    status.focus();
    button.disabled = false;
  }
});
