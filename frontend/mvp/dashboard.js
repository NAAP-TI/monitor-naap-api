"use strict";

const find = (id) => document.getElementById(id);
const form = find("search-form");
const ufSelect = find("uf");
const statusLine = find("query-status");
const quickFilter = find("quick-filter");
const pagePrevious = find("prev");
const pageNext = find("next");
const modal = find("details");
const documentsButton = find("detail-documents-load");
const documentsList = find("detail-documents");
const documentsStatus = find("detail-documents-status");
const locale = new Intl.NumberFormat("pt-BR");
const reais = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const clock = new Intl.DateTimeFormat("pt-BR", {
  dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo"
});
const calendar = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit"
});
const statusColors = ["#91476d", "#49263d", "#a36e19", "#c27aa1", "#486b70", "#7a6a80"];
let applied = null;
let result = null;
let busy = false;
let documentControl;
let documentsRequest;

for (const uf of "AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO".split(" ")) {
  ufSelect.add(new Option(uf, uf));
}
const { year, month, day } = Object.fromEntries(calendar.formatToParts(new Date()).map(({ type, value }) => [type, value]));
const today = `${year}-${month}-${day}`;
const firstDay = new Date(today + "T00:00:00Z");
firstDay.setUTCDate(firstDay.getUTCDate() - 6);
form.elements.start.value = firstDay.toISOString().slice(0, 10);
form.elements.end.value = today;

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
  if (error) statusLine.focus();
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

function matchingDocumentControl(item) {
  const reference = /^([A-Z0-9]{12}[0-9]{2})-1-([0-9]{1,10})\/([0-9]{4})$/.exec(item.id);
  if (!reference || item.cnpj !== reference[1] || !URL.canParse(item.source_url)) return null;
  const path = new URL(item.source_url).pathname;
  return path.endsWith(`/orgaos/${reference[1]}/compras/${reference[3]}/${Number(reference[2])}`) ? item.id : null;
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
  documentsRequest?.abort();
  documentControl = matchingDocumentControl(item);
  documentsButton.disabled = !documentControl;
  documentsButton.textContent = "Consultar documentos";
  documentsList.replaceChildren();
  documentsList.hidden = true;
  documentsStatus.textContent = documentControl ? "" : "Referência de documentos indisponível para esta contratação.";
  documentsStatus.classList.remove("error");
  find("detail-source").href = item.source_url;
  modal.showModal();
}

documentsButton.addEventListener("click", async () => {
  const request = new AbortController();
  documentsRequest = request;
  documentsButton.disabled = true;
  documentsStatus.textContent = "Consultando documentos no PNCP…";
  documentsStatus.classList.remove("error");
  try {
    const query = new URLSearchParams({ control: documentControl });
    const { documents } = await window.naapRequest(`/api/licitacoes/documentos?${query}`, { signal: request.signal });
    if (request.signal.aborted) return;
    for (const attachment of documents) {
      const row = element("li");
      const link = element("a", attachment.title || `Documento ${attachment.number}`);
      link.href = attachment.source_url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      row.append(link);
      const description = [attachment.kind, attachment.published && dateAndTime(attachment.published)].filter(Boolean).join(" · ");
      if (description) row.append(element("p", description, "city-code"));
      documentsList.append(row);
    }
    documentsList.hidden = documents.length === 0;
    documentsStatus.textContent = documents.length === 0 ? "Nenhum documento publicado para esta contratação."
      : documents.length === 1 ? "1 documento encontrado." : `${documents.length} documentos encontrados.`;
  } catch (error) {
    if (request.signal.aborted) return;
    documentsStatus.textContent = error.message;
    documentsStatus.classList.add("error");
    documentsButton.textContent = "Tentar novamente";
    documentsButton.disabled = false;
  }
});

modal.addEventListener("close", () => {
  documentsRequest?.abort();
});

function render(nextResult, query) {
  result = nextResult;
  applied = query;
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
  const data = await window.naapRequest(path, options);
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
    if (error.status === 401) return;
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
  const query = searchFromForm();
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

window.naapRequest("/api/minhas-carteiras").then(window.naapNavigation).catch((error) => {
  find("session-status").textContent = "Menu indisponível. " + error.message;
});
