"use strict";

const statusLine = document.getElementById("team-status");
const members = document.getElementById("team-members");
const retry = document.getElementById("team-retry");
const profileLink = document.getElementById("team-profile");
let loading = false;
let refreshPending = false;

function memberCard(person) {
  const card = document.createElement("article");
  card.className = "panel admin-panel";
  const title = document.createElement("h2");
  title.textContent = person.name;
  const role = document.createElement("p");
  role.className = "city-code";
  role.textContent = person.lead ? "Contador-líder" : "Contador";
  card.append(title, role);
  if (person.clients.length) {
    const list = document.createElement("ul");
    list.className = "entity-list";
    for (const client of person.clients) {
      const item = document.createElement("li");
      item.textContent = client.entity ? `${client.entity} · ${client.city}` : `${client.city} · Todo o município`;
      list.append(item);
    }
    card.append(list);
  } else {
    const empty = document.createElement("p");
    empty.textContent = "Nenhuma carteira atribuída.";
    card.append(empty);
  }
  return card;
}

async function loadTeam() {
  if (loading) {
    refreshPending = true;
    return;
  }
  loading = true;
  members.hidden = true;
  members.replaceChildren();
  retry.hidden = true;
  profileLink.hidden = true;
  statusLine.classList.remove("error");
  statusLine.textContent = "Carregando equipe…";
  try {
    const profile = await window.naapRequest("/api/minhas-carteiras");
    window.naapNavigation(profile);
    const team = await window.naapRequest("/api/perfil/equipe");
    if (document.hidden || refreshPending) return;
    document.getElementById("team-group").textContent = team.group;
    members.replaceChildren(...team.members.map(memberCard));
    members.hidden = team.members.length === 0;
    statusLine.textContent = team.members.length ? "" : "Nenhuma outra conta ativa neste grupo.";
  } catch (error) {
    statusLine.classList.add("error");
    statusLine.textContent = error.message;
    retry.hidden = error.status === 401 || error.status === 403;
    profileLink.hidden = error.status !== 403;
  } finally {
    loading = false;
    if (refreshPending) {
      refreshPending = false;
      if (!document.hidden) loadTeam();
    }
  }
}

retry.addEventListener("click", loadTeam);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) {
    members.hidden = true;
    members.replaceChildren();
  } else loadTeam();
});
loadTeam();
