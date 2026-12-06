"use strict";

const find = (id) => document.getElementById(id);
const preferences = find("notification-form");
const preferenceFields = preferences.querySelector("fieldset");
const preferenceStatus = find("notification-status");
const preferenceRetry = find("notification-retry");
const events = ["publications", "changes", "deadlines"];

async function showPortfolio(data) {
  window.naapNavigation(data);
  if (data.general_admin) {
    find("portfolio-status").textContent = "";
    find("general-profile-name").textContent = data.account;
    find("general-profile").hidden = false;
    document.querySelector(".page-header p").textContent = "Consulte os dados da sua conta administrativa.";
    return;
  }
  find("ordinary-profile").hidden = false;
  const panels = await import("/static/panels.js").catch(() => null);
  if (!panels) {
    const status = find("portfolio-status");
    status.classList.add("error");
    status.textContent = "O painel de carteiras está indisponível. Recarregue para tentar novamente.";
    return;
  }
  document.body.classList.add("account-dashboard");
  document.querySelector(".page-header").hidden = true;
  panels.renderPortfolio(find("portfolio-panel"), data);
  find("portfolio-status").textContent = "";
}

function showPreferences(data) {
  for (const name of events) preferences.elements[name].checked = data[name];
}

preferences.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (preferenceFields.disabled) return;
  const choices = Object.fromEntries(events.map((name) => [name, preferences.elements[name].checked]));
  preferenceFields.disabled = true;
  preferenceStatus.classList.remove("error");
  preferenceStatus.textContent = "Salvando…";
  try {
    const saved = await window.naapRequest("/api/perfil/notificacoes", {
      method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(choices),
    });
    showPreferences(saved);
    preferenceStatus.textContent = "Preferências salvas.";
  } catch (error) {
    preferenceStatus.classList.add("error");
    preferenceStatus.textContent = error.message;
  } finally {
    preferenceFields.disabled = false;
  }
});

async function loadPreferences() {
  preferenceRetry.hidden = true;
  preferenceStatus.classList.remove("error");
  preferenceStatus.textContent = "Carregando preferências…";
  try {
    showPreferences(await window.naapRequest("/api/perfil/notificacoes"));
    preferenceFields.disabled = false;
    preferenceStatus.textContent = "";
  } catch (error) {
    preferenceStatus.classList.add("error");
    preferenceStatus.textContent = error.message;
    preferenceRetry.hidden = error.status === 401;
  }
}

preferenceRetry.addEventListener("click", async () => {
  await loadPreferences();
  (preferenceFields.disabled ? preferenceRetry : preferences.elements.publications).focus();
});

window.naapRequest("/api/minhas-carteiras").then(async (data) => {
  await showPortfolio(data);
  if (!data.general_admin) await loadPreferences();
}).catch((error) => {
  const status = find("portfolio-status");
  status.classList.add("error");
  status.textContent = error.message;
});
