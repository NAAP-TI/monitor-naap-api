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
      const error = await response.json();
      throw new Error(typeof error.detail === "string" ? error.detail : "Verifique os campos informados.");
    }
    form.reset();
    try { localStorage.setItem("naap-session-change", crypto.randomUUID()); } catch { /* Session remains valid. */ }
    location.replace("/perfil");
  } catch (error) {
    form.elements.password.value = "";
    form.elements.password.focus();
    status.classList.add("error");
    status.textContent = error.message;
    button.disabled = false;
  }
});
