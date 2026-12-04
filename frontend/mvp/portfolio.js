"use strict";

const find = (id) => document.getElementById(id);
const grid = find("municipalities");
const preferences = find("notification-form");
const preferenceFields = preferences.querySelector("fieldset");
const preferenceStatus = find("notification-status");
const events = ["publications", "changes", "deadlines"];

function element(tag, value, className) {
  const item = document.createElement(tag);
  if (value) item.textContent = value;
  if (className) item.className = className;
  return item;
}

function showPortfolio(data) {
  window.naapNavigation(data);
  find("portfolio-status").textContent = "";
  if (data.general_admin) {
    find("general-profile-name").textContent = data.account;
    find("general-profile").hidden = false;
    document.querySelector(".page-header p").textContent = "Consulte os dados da sua conta administrativa.";
    return;
  }
  find("ordinary-profile").hidden = false;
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
  find("carteiras").hidden = false;
  find("portfolio-status").textContent = "";
  if (location.hash === "#carteiras") find("carteiras").scrollIntoView();
  else if (location.hash === "#notificacoes") find("notificacoes").scrollIntoView();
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

window.naapRequest("/api/minhas-carteiras").then((data) => {
  showPortfolio(data);
  if (data.general_admin) return;
  return window.naapRequest("/api/perfil/notificacoes").then((values) => {
    showPreferences(values);
    preferenceFields.disabled = false;
    preferenceStatus.textContent = "";
  }).catch((error) => {
    preferenceStatus.classList.add("error");
    preferenceStatus.textContent = error.message;
  });
}).catch((error) => {
  const status = find("portfolio-status");
  status.classList.add("error");
  status.textContent = error.message;
});
