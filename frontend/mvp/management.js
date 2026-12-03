"use strict";

const find = (id) => document.getElementById(id);
const content = find("management-content");
const groupContent = find("group-content");
const group = find("management-group");
const signOut = find("sign-out");
const assignment = find("assign-form");
const forms = [...content.querySelectorAll("form[data-operation]")];
const municipalityFields = content.querySelectorAll("[data-municipality]");
let directory;
let busy = false;

function message(value, error = false) {
  const status = find("management-status");
  status.textContent = value;
  status.classList.toggle("error", error);
}

async function request(path, method = "GET", data) {
  const options = { method };
  if (data) {
    options.headers = { "Content-Type": "application/json" };
    options.body = JSON.stringify(data);
  }
  return window.naapRequest(path, options);
}

function options(select, placeholder, values) {
  const previous = select.value;
  select.replaceChildren(new Option(placeholder, "", true, true));
  for (const [id, label] of values) select.add(new Option(label, id));
  if (values.some(([id]) => id === previous)) select.value = previous;
}

function row(label, action, onClick) {
  const item = document.createElement("li");
  const text = document.createElement("span");
  text.textContent = label;
  item.append(text);
  if (action) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = action;
    button.addEventListener("click", onClick);
    item.append(button);
  }
  return item;
}

function updateScopes() {
  const ibge = assignment.elements.ibge.value;
  const entities = directory.entities.filter((entity) => entity.ibge === ibge);
  const scopes = entities.map((entity) => [entity.cnpj, `${entity.name} (${entity.cnpj})`]);
  if (ibge) scopes.push(["municipality", "Todo o município, incluindo entidades futuras"]);
  options(assignment.elements.cnpj, "Selecione o escopo", scopes);
}

async function loadGroup() {
  groupContent.hidden = true;
  if (!group.value) return;
  directory = await request(`/api/gestao?group_id=${encodeURIComponent(group.value)}`);
  for (const field of municipalityFields) {
    options(field, "Selecione o município", directory.municipalities.map(({ ibge, name }) => [ibge, name]));
  }
  options(assignment.elements.username, "Selecione o usuário",
    directory.users.filter(({ enabled }) => enabled).map(({ username, name }) => [username, `${name} (${username})`]));
  updateScopes();
  find("management-users").replaceChildren(...directory.users.map(({ username, name, enabled }) =>
    enabled ? row(`${name} (${username})`, "Desativar", () => {
      if (confirm(`Desativar ${username} e encerrar suas sessões?`)) update({ operation: "disable-account", username });
    }) : row(`${name} (${username}) — desativado`)));
  find("management-municipalities").replaceChildren(...directory.municipalities.map(({ name, ibge }) => row(`${name} (${ibge})`)));
  find("management-entities").replaceChildren(...directory.entities.map(({ name, cnpj }) => row(`${name} (${cnpj})`)));
  find("management-assignments").replaceChildren(...directory.assignments.map(({ id, username, ibge, cnpj }) => {
    const city = directory.municipalities.find((municipality) => municipality.ibge === ibge)?.name || ibge;
    const scope = cnpj ? `${city}, CNPJ ${cnpj}` : `${city}, todo o município`;
    return row(`${username} — ${scope}`, "Revogar", () => {
      if (confirm(`Revogar o acesso de ${username} a ${scope}?`)) update({ operation: "revoke", assignment_id: id });
    });
  }));
  groupContent.hidden = false;
}

async function loadGroups() {
  const groups = await request("/api/gestao");
  options(group, "Selecione o grupo", groups.map(({ id, name }) => [id, name]));
  if (groups.length === 1) group.value = groups[0].id;
  await loadGroup();
  content.hidden = false;
  signOut.hidden = false;
  find("management-login").hidden = true;
}

async function run(action) {
  if (busy) return;
  busy = true;
  content.inert = true;
  signOut.disabled = true;
  message("Aguarde…");
  try {
    message(await action() || "");
  } catch (error) {
    if (error.status === 401 || error.status === 403) {
      content.hidden = true;
      find("management-login").hidden = false;
    }
    message(error.message, true);
  } finally {
    signOut.disabled = false;
    content.inert = false;
    busy = false;
  }
}

function update(data, form) {
  return run(async () => {
    if (data.operation !== "create-group") data.group_id = group.value;
    try {
      await request("/api/gestao", "POST", data);
      form?.reset();
    } finally {
      if (form?.elements.password) form.elements.password.value = "";
    }
    if (data.operation === "create-group") await loadGroups();
    else await loadGroup();
    return "Alteração salva.";
  });
}

for (const form of forms) {
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    data.operation = form.dataset.operation;
    if (data.cnpj) data.cnpj = data.cnpj === "municipality" ? null : data.cnpj.toUpperCase();
    update(data, form);
  });
}
group.addEventListener("change", () => {
  for (const form of forms.filter((form) => groupContent.contains(form))) form.reset();
  run(loadGroup);
});
assignment.elements.ibge.addEventListener("change", updateScopes);
run(loadGroups);
