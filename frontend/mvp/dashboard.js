"use strict";

const find = (id) => document.getElementById(id);
const form = find("search-form");
const ufSelect = find("uf");
const statusLine = find("query-status");
const quickFilter = find("quick-filter");
const pagePrevious = find("prev");
const pageNext = find("next");
const modal = find("details");
const locale = new Intl.NumberFormat("pt-BR");
const reais = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const clock = new Intl.DateTimeFormat("pt-BR", {
  dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo"
});
const statusColors = ["#315dd0", "#2c8b9f", "#805bb8", "#c07a28", "#5e7799", "#8493aa"];
let applied = null;
let result = null;
let busy = false;

for (const uf of "AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO".split(" ")) {
  ufSelect.add(new Option(uf, uf));
}
ufSelect.value = "MA";
const savedFiltersKey = "naap-monitor-last-search";

function searchFromForm() {
  const fields = new FormData(form);
  return {
    start: fields.get("start"),
    end: fields.get("end"),
    modality: Number(fields.get("modality")),
    uf: fields.get("uf"),
    cnpj: fields.get("cnpj").replace(/[.\/\s-]/g, "").toUpperCase(),
    page: 1
  };
}

function notice(text, error = false) {
  statusLine.textContent = text;
  statusLine.classList.toggle("error", error);
}

function setBusy(value) {
  busy = value;
  find("run-query").disabled = value;
  find("run-query").textContent = value ? "Consultando…" : "Consultar PNCP";
  find("results").setAttribute("aria-busy", String(value));
  updatePaging();
}

function updatePaging() {
  pagePrevious.disabled = busy || !result || result.page <= 1;
  pageNext.disabled = busy || !result || !result.pages || result.page >= Math.min(result.pages, 5000);
}

function shortDate(value) {
  const parts = typeof value === "string" && value.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return parts ? [parts[3], parts[2], parts[1]].join("/") : "—";
}

function dateAndTime(value) {
  if (typeof value !== "string") return "—";
  const parts = value.match(/^\d{4}-\d{2}-\d{2}[T ](\d{2}:\d{2}(?::\d{2})?)(?:\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/);
  if (!parts) return shortDate(value);
  const zone = parts[2] === "Z" ? "UTC" : parts[2] || "fuso não informado";
  return shortDate(value) + " às " + parts[1] + " (" + zone + ")";
}

function place(record) {
  return [record.city, record.state].filter(Boolean).join(" / ") || "—";
}

function estimated(value) {
  if (value === null || value === "" || !Number.isFinite(Number(value))) return "—";
  return reais.format(Number(value));
}

function element(tag, text, className) {
  const el = document.createElement(tag);
  if (text != null) el.textContent = text;
  if (className) el.className = className;
  return el;
}

function normalized(text) {
  return text.toLocaleLowerCase("pt-BR").normalize("NFD").replace(/\p{M}/gu, "");
}

function rankedCounts(items, key) {
  const counts = new Map();
  for (const item of items) {
    const name = key(item);
    if (name) counts.set(name, (counts.get(name) || 0) + 1);
  }
  return Array.from(counts).sort(([nameA, countA], [nameB, countB]) =>
    countB - countA || nameA.localeCompare(nameB, "pt-BR"));
}

function renderMunicipalities(items) {
  const chart = find("municipality-chart");
  const empty = find("municipality-empty");
  const municipalities = rankedCounts(items, (item) => item.city ? place(item) : "");
  find("cities").textContent = locale.format(municipalities.length);
  chart.replaceChildren();
  for (const [name, count] of municipalities.slice(0, 5)) {
    const row = element("li");
    const bar = element("progress");
    bar.max = municipalities[0][1];
    bar.value = count;
    bar.setAttribute("aria-hidden", "true");
    row.append(element("span", name), bar, element("strong", locale.format(count)));
    chart.append(row);
  }
  chart.hidden = municipalities.length === 0;
  empty.hidden = !chart.hidden;
  empty.textContent = items.length ? "Municípios não informados nesta página." : "Nenhum registro nesta página.";
}

function renderSituations(items) {
  const chart = find("situation-chart");
  const legend = find("situation-legend");
  const empty = find("situation-empty");
  const ranked = rankedCounts(items, (item) => item.status || "Não informada");
  const statuses = ranked.length > statusColors.length
    ? [...ranked.slice(0, 5), ["Demais situações", ranked.slice(5).reduce((sum, [, count]) => sum + count, 0)]]
    : ranked;
  chart.hidden = statuses.length === 0;
  empty.hidden = !chart.hidden;
  empty.textContent = "Nenhum registro nesta página.";
  legend.replaceChildren();
  find("situation-total").textContent = locale.format(items.length);
  const context = find("situation-ring").getContext("2d");
  context?.clearRect(0, 0, 256, 256);
  let angle = -Math.PI / 2;
  for (const [index, [name, count]] of statuses.entries()) {
    const row = element("li");
    const swatch = element("span", null, "swatch");
    swatch.setAttribute("aria-hidden", "true");
    row.append(swatch, element("span", name), element("strong", locale.format(count)));
    legend.append(row);
    if (!context) continue;
    const end = angle + count / items.length * Math.PI * 2;
    const gap = statuses.length > 1 ? Math.min(.035, (end - angle) / 4) : 0;
    context.beginPath();
    context.arc(128, 128, 99, angle + gap, end - gap);
    context.strokeStyle = statusColors[index];
    context.lineWidth = 45;
    context.stroke();
    angle = end;
  }
}

function renderPageValue(items) {
  let sum = 0;
  let reported = 0;
  for (const { value } of items) {
    const amount = Number(value);
    if (value == null || value === "" || !Number.isFinite(amount)) continue;
    sum += amount;
    reported += 1;
  }
  find("page-value").textContent = reported ? reais.format(sum) : "—";
  find("value-context").textContent = reported
    ? locale.format(reported) + " de " + locale.format(items.length) + " com valor informado"
    : "Nenhum valor informado na página";
}

function renderRows() {
  const empty = find("empty");
  const body = find("rows");
  const needle = normalized(quickFilter.value.trim());
  const items = result ? result.items.filter((item) =>
    !needle || normalized([item.title, item.organization, item.city, item.cnpj, item.id].join(" ")).includes(needle)
  ) : [];
  body.replaceChildren();
  for (const item of items) {
    const row = element("tr");
    const heading = element("td");
    const title = item.title.length > 112 ? item.title.slice(0, 109).trimEnd() + "…" : item.title;
    const button = element("button", title, "record-title");
    button.type = "button";
    button.addEventListener("click", () => showDetails(item));
    heading.append(button, element("span", item.organization || item.id, "record-org"));
    const situation = element("td");
    situation.append(element("span", item.status || "Não informada", "tag"));
    row.append(heading, element("td", place(item)), element("td", shortDate(item.published)),
      element("td", estimated(item.value)), situation);
    body.append(row);
  }
  find("table-wrap").hidden = items.length === 0;
  empty.hidden = items.length > 0;
  if (result && !items.length) {
    empty.replaceChildren(
      element("strong", needle ? "Nenhum resultado nesta página" : "Nenhuma contratação encontrada"),
      element("p", needle ? "Altere ou limpe a busca local." : "Altere os filtros ou navegue para a página anterior.")
    );
  }
  const pages = result && result.pages ? " de " + locale.format(result.pages) : "";
  find("page-label").textContent = result
    ? "Página " + locale.format(result.page) + pages + " · " + locale.format(items.length) + " exibidas"
    : "—";
}

function showDetails(item) {
  find("detail-object").textContent = item.title;
  const fields = find("detail-fields");
  fields.replaceChildren();
  for (const [label, value] of [
    ["Controle PNCP", item.id], ["Situação", item.status], ["Órgão", item.organization],
    ["CNPJ do órgão", item.cnpj], ["Unidade", item.unit], ["Município", place(item)],
    ["Modalidade", item.modality], ["Valor estimado", estimated(item.value)],
    ["Publicação", dateAndTime(item.published)], ["Encerramento das propostas", dateAndTime(item.deadline)],
    ["Atualização no PNCP", dateAndTime(item.updated)]
  ]) {
    const group = element("div");
    group.append(element("dt", label), element("dd", value || "—"));
    fields.append(group);
  }
  find("detail-source").href = item.source_url;
  modal.showModal();
}

function render(nextResult, query) {
  result = nextResult;
  applied = query;
  try {
    sessionStorage.setItem(savedFiltersKey, JSON.stringify(query));
  } catch {
    // The dashboard also works with browser storage disabled.
  }
  const modality = Array.from(form.elements.modality.options).find((option) => Number(option.value) === query.modality);
  find("total").textContent = result.total === null ? "—" : locale.format(result.total);
  find("shown").textContent = locale.format(result.items.length);
  renderMunicipalities(result.items);
  renderSituations(result.items);
  renderPageValue(result.items);
  find("page-metric").textContent = "Página " + locale.format(result.page);
  find("source").classList.toggle("cached", result.cached);
  find("source").querySelector("span").textContent = result.cached ? "Consulta salva" : "Resposta do PNCP";
  const fetchedAt = clock.format(new Date(result.fetched_at));
  find("result-context").textContent = [
    shortDate(query.start) + " a " + shortDate(query.end),
    modality?.textContent, query.uf || "Brasil", query.cnpj, "Consulta em " + fetchedAt
  ].filter(Boolean).join(" · ");
  quickFilter.value = "";
  quickFilter.disabled = result.items.length === 0;
  renderRows();
  updatePaging();
}

async function request(path, options) {
  const response = await fetch(path, options);
  const data = await response.json();
  if (!response.ok) {
    const detail = Array.isArray(data.detail) ? data.detail[0]?.msg : data.detail;
    throw new Error(detail || "Não foi possível concluir a consulta.");
  }
  return data.result;
}

async function refresh(query, preferSaved = false) {
  if (busy) return;
  setBusy(true);
  notice("Consultando o PNCP. A resposta pode levar alguns segundos…");
  try {
    if (preferSaved) {
      const saved = await request("/api/licitacoes?" + new URLSearchParams(query));
      if (saved) {
        render(saved, query);
        notice("Exibindo a página salva. A data da consulta aparece nos resultados.");
        return;
      }
    }
    const data = await request("/api/licitacoes/atualizar", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(query)
    });
    render(data, query);
    notice("Consulta concluída. Resultado armazenado neste ambiente.");
  } catch (error) {
    let saved = null;
    try {
      saved = await request("/api/licitacoes?" + new URLSearchParams(query));
    } catch {
      // Keep the last visible result if even the exact cached page is unavailable.
    }
    if (saved) render(saved, query);
    notice(error.message + (result ? " Os resultados salvos continuam visíveis com os filtros aplicados." : ""), true);
  } finally {
    setBusy(false);
  }
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  refresh(searchFromForm());
});
quickFilter.addEventListener("input", renderRows);
pagePrevious.addEventListener("click", () => refresh({ ...applied, page: result.page - 1 }, true));
pageNext.addEventListener("click", () => refresh({ ...applied, page: result.page + 1 }, true));

async function start() {
  let query = searchFromForm();
  try {
    const previous = JSON.parse(sessionStorage.getItem(savedFiltersKey));
    if (previous && typeof previous.start === "string" && typeof previous.end === "string") {
      for (const key of ["start", "end", "modality", "uf", "cnpj"]) {
        form.elements[key].value = String(previous[key]);
      }
      query = { ...searchFromForm(), page: Number(previous.page) || 1 };
    }
  } catch {
    // Use the presentation defaults if there is no readable prior search.
  }
  try {
    const saved = await request("/api/licitacoes?" + new URLSearchParams(query));
    if (saved) {
      render(saved, query);
      notice("Exibindo a última consulta salva. Selecione Consultar PNCP para atualizar.");
    } else {
      notice("Pronto para consultar a API oficial.");
    }
  } catch (error) {
    notice(error.message, true);
  } finally {
    setBusy(false);
  }
}

start();
