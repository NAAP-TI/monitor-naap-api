"use strict";

const find = (id) => document.getElementById(id);
const panel = find("admin-content");
const login = find("admin-login");
const signOut = find("sign-out");
const groupForm = find("group-form");
const accountForm = find("account-form");
const groupSelect = accountForm.elements.group_id;
const dateTime = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" });

function message(id, text, error = false) {
  const target = find(id);
  target.textContent = text;
  target.classList.toggle("error", error);
}

async function request(path, method = "GET", fields) {
  const options = { method };
  if (fields) {
    options.headers = { "Content-Type": "application/json" };
    options.body = JSON.stringify(fields);
  }
  const response = await fetch(path, options);
  if (response.status === 204) return;
  const data = await response.json();
  if (!response.ok) {
    const error = new Error(typeof data.detail === "string" ? data.detail : "Verifique os campos e tente novamente.");
    error.status = response.status;
    throw error;
  }
  return data;
}

function showUnavailable(text) {
  panel.hidden = true;
  login.hidden = false;
  signOut.hidden = true;
  accountForm.elements.password.value = "";
  message("admin-status", text, true);
}

function render(data, selectedGroup) {
  const groups = find("groups");
  groups.replaceChildren();
  groupSelect.replaceChildren(new Option("Selecione um grupo", "", true, true));
  for (const group of data.groups) {
    const row = document.createElement("li");
    const name = document.createElement("strong");
    name.textContent = group.name;
    const members = document.createElement("span");
    members.textContent = group.members === 1 ? "1 contador" : group.members + " contadores";
    row.append(name, members);
    groups.append(row);
    groupSelect.add(new Option(group.name, group.id));
  }
  if (data.groups.some((group) => group.id === selectedGroup)) groupSelect.value = selectedGroup;
  find("account-fields").disabled = data.groups.length === 0;
  find("groups-empty").hidden = data.groups.length > 0;
  find("group-count").textContent = data.groups.length;
  find("member-count").textContent = data.groups.reduce((total, group) => total + group.members, 0);
  find("expiration").textContent = "Acesso válido até " + dateTime.format(new Date(data.expires_at));
  panel.hidden = false;
  login.hidden = true;
  signOut.hidden = false;
  message("admin-status", "");
}

async function loadGroups(selectedGroup = groupSelect.value) {
  const data = await request("/api/administracao");
  render(data, selectedGroup);
}

function handleFailure(error) {
  if (error.status === 401 || error.status === 403 || error.status === 404) showUnavailable(error.message);
  else message("admin-status", "Não foi possível atualizar a lista. Recarregue a página para tentar novamente.", true);
}

function handleForm(form, path, status, success, groupForResult) {
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = form.querySelector('button[type="submit"]');
    if (button.disabled) return;
    button.disabled = true;
    message(status, "Salvando…");
    const fields = Object.fromEntries(new FormData(form));
    try {
      const result = await request(path, "POST", fields);
      form.reset();
      message(status, success);
      await loadGroups(groupForResult(result, fields)).catch(handleFailure);
    } catch (error) {
      if (error.status === 401) showUnavailable(error.message);
      else message(status, error.message, true);
    } finally {
      if (form.elements.password) form.elements.password.value = "";
      button.disabled = false;
    }
  });
}

handleForm(groupForm, "/api/administracao/grupos", "group-status", "Grupo criado.", (result) => result.id);
handleForm(accountForm, "/api/administracao/usuarios", "account-status", "Contador cadastrado.", (_, fields) => fields.group_id);

signOut.addEventListener("click", async () => {
  signOut.disabled = true;
  try {
    await request("/api/sessao", "DELETE");
    location.replace("/minhas-carteiras");
  } catch (error) {
    message("admin-status", error.message, true);
    signOut.disabled = false;
  }
});

window.addEventListener("pageshow", (event) => {
  if (event.persisted) loadGroups().catch(handleFailure);
});
loadGroups().catch((error) => showUnavailable(error.message));
