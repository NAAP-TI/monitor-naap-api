"use strict";

const find = (id) => document.getElementById(id);
const status = find("portfolio-status");
const form = find("login-form");
const signIn = find("sign-in");
const signOut = find("sign-out");
const loginPanel = find("login-panel");
const portfolio = find("portfolio");
const grid = find("municipalities");
const adminLink = find("admin-link");
let verification = 0;

function element(tag, value, className) {
  const item = document.createElement(tag);
  if (value) item.textContent = value;
  if (className) item.className = className;
  return item;
}

function message(value, error = false) {
  status.hidden = !value;
  status.textContent = value;
  status.classList.toggle("error", error);
}

async function request(path, options) {
  const response = await fetch(path, options);
  if (response.status === 204) return null;
  const payload = await response.json();
  if (!response.ok) {
    const error = new Error(typeof payload.detail === "string" ? payload.detail : "Verifique os campos informados.");
    error.status = response.status;
    throw error;
  }
  return payload;
}

function showLogin() {
  grid.replaceChildren();
  find("portfolio-title").textContent = "";
  find("portfolio-group").textContent = "";
  portfolio.hidden = true;
  signOut.hidden = true;
  adminLink.hidden = true;
  loginPanel.hidden = false;
}

function showPortfolio(data) {
  grid.replaceChildren();
  let totalEntities = 0;
  for (const city of data.municipalities) {
    const card = element("article", "", "panel municipality-card");
    card.append(element("h3", city.name), element("p", "IBGE " + city.code, "city-code"));
    if (city.entities.length === 0) {
      card.append(element("p", "Nenhuma entidade disponível nesta atribuição.", "city-code"));
    } else {
      const list = element("ul", "", "entity-list");
      for (const entity of city.entities) {
        const row = element("li");
        row.append(element("strong", entity.name), element("span", "CNPJ " + entity.cnpj));
        list.append(row);
        totalEntities += 1;
      }
      card.append(list);
    }
    grid.append(card);
  }
  find("portfolio-title").textContent = data.account;
  find("portfolio-group").textContent = data.group;
  find("portfolio-count").textContent = data.municipalities.length;
  find("entity-count").textContent = totalEntities;
  find("portfolio-empty").hidden = data.municipalities.length > 0;
  loginPanel.hidden = true;
  portfolio.hidden = false;
  signOut.hidden = false;
  adminLink.hidden = !data.temporary_admin;
  message("");
}

async function loadPortfolio() {
  const current = ++verification;
  try {
    const data = await request("/api/minhas-carteiras");
    if (current === verification) showPortfolio(data);
  } catch (error) {
    if (current !== verification) return;
    showLogin();
    message(error.status === 401 ? "" : error.message, error.status !== 401);
  }
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (signIn.disabled) return;
  signIn.disabled = true;
  message("Entrando…");
  const data = new FormData(form);
  try {
    await request("/api/sessao", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: data.get("username"), password: data.get("password") }),
    });
    form.reset();
    await loadPortfolio();
  } catch (error) {
    form.elements.password.value = "";
    message(error.message, true);
    form.elements.password.focus();
  } finally {
    signIn.disabled = false;
  }
});

signOut.addEventListener("click", async () => {
  signOut.disabled = true;
  try {
    await request("/api/sessao", { method: "DELETE" });
    verification += 1;
    showLogin();
    message("Sessão encerrada.");
    form.elements.username.focus();
  } catch (error) {
    message(error.message, true);
  } finally {
    signOut.disabled = false;
  }
});

function recheckSession() {
  if (!signIn.disabled && !signOut.disabled) {
    portfolio.hidden = true;
    adminLink.hidden = true;
    grid.replaceChildren();
    loadPortfolio();
  }
}

window.addEventListener("pageshow", (event) => {
  if (event.persisted) recheckSession();
});
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") recheckSession();
});
loadPortfolio();
