// Notas no modelo do time: o contador envia o relatório em PDF ou Word (hoje, o Balanço Financeiro) e o modelo do grupo,
// com os campos a preencher grifados. O sistema identifica o cliente e o exercício pelo cabeçalho, lê os valores sem
// IA, confere as somas e preenche o Word. Cliente fora da carteira também vale (identificado pelo IBGE e pelo nome). O que não está no relatório (ex.: deduções do FUNDEB) é pedido numa lista
// curta; o que faltar continua grifado no Word.
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import {
  Braces, CircleAlert, CircleCheck, Download, FileSpreadsheet, FileText, FileUp, FolderCog, PenLine, RotateCcw, Save, Sparkles, Trash2,
  Upload, Wand2,
} from "lucide-react";
import { api, download } from "../api.js";
import { useProfile } from "../App.jsx";
import { Link, useRouter } from "../router.jsx";
import {
  Badge, Button, Callout, Card, Dialog, Empty, Field, IconButton, LoadingCard, formatDateTime, timeAgo, useLoad,
  useToast,
} from "../components/ui.jsx";
import { FieldPicker, NOTES, decimal, parseAmount } from "./BalanceNotes.jsx";

export const TEMPLATES = "/api/notas-modelos";
const REPORT = /\.(pdf|docx?|odt|rtf)$/i;
const STATEMENTS = {
  bf: "Balanço Financeiro", bp: "Balanço Patrimonial", bo: "Balanço Orçamentário", dvp: "DVP", dfc: "DFC", geral: "Geral",
};
const SUGGESTED = { true: ["Reconhecido", "success"], padrao: ["Texto padrão", "neutral"], false: ["Conferir", "warning"] };
const FILL = { ok: ["Pronto", "success"], completar: ["Falta valor", "danger"], conferir: ["Conferir no modelo", "warning"] };
const CHOSEN = "naap-notes-template:";

// Modelo em uso: o último escolhido neste documento, senão o mais recente do Balanço Financeiro.
const latest = (templates) => [...templates].sort((a, b) => (a.statement === "bf") !== (b.statement === "bf")
  ? (a.statement === "bf" ? -1 : 1) : String(b.updated_at).localeCompare(String(a.updated_at)))[0];

// ---------- Fluxo direto: relatório + modelo -> notas preenchidas ----------

export function QuickFill() {
  const toast = useToast();
  const profile = useProfile();
  const { navigate } = useRouter();
  const list = useLoad(() => api(TEMPLATES));
  const pdfInput = useRef(null);
  const docxInput = useRef(null);
  const [pdfs, setPdfs] = useState([]);
  const [docx, setDocx] = useState(null);
  const [selected, setSelected] = useState(null);
  const [busy, setBusy] = useState("");
  const [pending, setPending] = useState(null);
  const [rows, setRows] = useState(null);
  const [managing, setManaging] = useState(false);
  const [reviewing, setReviewing] = useState(null);
  const templates = list.data?.templates ?? [];
  const current = templates.find((item) => item.id === selected) ?? (templates.length ? latest(templates) : null);
  const clients = useMemo(() => (profile.municipalities ?? []).flatMap((city) => [
    ...(city.municipal_scope ? [{ value: city.code, label: `${city.name} (município)` }] : []),
    ...city.entities.map((entity) => ({ value: `${city.code}|${entity.cnpj}`, label: `${entity.name} · ${city.name}` })),
  ]), [profile.municipalities]);

  const ensureTemplate = async () => {
    if (!docx) return current.id;
    setBusy("Lendo o modelo do time…");
    const query = new URLSearchParams({ nome: docx.name.replace(/\.(docx|doc|odt|rtf|pdf)$/i, "").slice(0, 120), demonstrativo: "bf", arquivo: docx.name });
    const item = await api(`${TEMPLATES}?${query}`, { method: "POST", file: docx });
    setDocx(null);
    setSelected(item.id);
    list.reload();
    return item.id;
  };

  // Um relatório: identifica e abre as notas.
  const runOne = async (event) => {
    event?.preventDefault();
    const form = event ? Object.fromEntries(new FormData(event.currentTarget)) : {};
    try {
      const template = pending?.template ?? await ensureTemplate();
      setBusy("Lendo o relatório e identificando o cliente…");
      const result = await readReport(pdfs[0], form.client, form.year);
      if (!result.identified) {
        setPending({ ...result, template });
        return;
      }
      sessionStorage.setItem(CHOSEN + result.id, template);
      toast(result.created ? `Notas de ${result.client} (${result.year}) criadas.` : `Notas de ${result.client} (${result.year}) atualizadas com o relatório.`);
      navigate(`/notas/${result.id}`);
    } catch (failure) {
      toast(failure.message, "error");
    } finally {
      setBusy("");
    }
  };

  // Vários relatórios: um por vez, cada um no seu cliente, todos no mesmo modelo.
  const runMany = async () => {
    try {
      const template = await ensureTemplate();
      const next = pdfs.map((file) => ({ key: `${file.name}-${file.size}`, file, state: "fila" }));
      setRows({ template, items: next });
      for (const [index, row] of next.entries()) {
        setBusy(`Preenchendo ${index + 1} de ${next.length}…`);
        next[index] = await fillRow(row, template);
        setRows({ template, items: [...next] });
      }
    } catch (failure) {
      toast(failure.message, "error");
    } finally {
      setBusy("");
    }
  };

  const pick = (files) => {
    const chosen = [...files].filter((file) => REPORT.test(file.name)).slice(0, 60);
    if (files.length > 60) toast("Até 60 relatórios por lote. Os demais ficaram de fora.", "error");
    setPdfs(chosen);
    setPending(null);
    setRows(null);
  };
  const many = pdfs.length > 1;

  return (
    <Card title="Preencher notas no modelo do time"
      description="Envie um ou vários relatórios e o Word padrão do grupo. O sistema identifica o município e a entidade de cada um, faz as contas e preenche os campos grifados."
      action={<Button size="sm" variant="ghost" icon={FolderCog} onClick={() => setManaging(true)}>Modelos do grupo</Button>}>
      <div className="quick-slots">
        <button type="button" className={`quick-slot${pdfs.length ? " ready" : ""}`} onClick={() => pdfInput.current.click()}>
          <FileText size={22} aria-hidden="true" />
          <span>
            <strong>1. Relatórios (PDF ou Word)</strong>
            <span className="subtle">{pdfs.length === 1 ? pdfs[0].name : many ? `${pdfs.length} relatórios: ${pdfs.slice(0, 3).map((file) => file.name).join(", ")}${pdfs.length > 3 ? "…" : ""}` : "Balanço Financeiro (Anexo 13), de qualquer município ou entidade. Pode selecionar vários de uma vez."}</span>
          </span>
          {pdfs.length ? <CircleCheck size={18} className="ok" aria-hidden="true" /> : <Upload size={18} aria-hidden="true" />}
        </button>
        <div className={`quick-slot as-box${docx || current ? " ready" : ""}`}>
          <FileUp size={22} aria-hidden="true" />
          <span>
            <strong>2. Modelo do time (Word ou PDF)</strong>
            {docx ? <span className="subtle">{docx.name} (novo)</span> : templates.length > 1 ? (
              <select className="select quick-select" aria-label="Modelo usado" value={current.id} onChange={(event) => setSelected(event.target.value)}>
                {templates.map((item) => <option key={item.id} value={item.id}>{item.name} ({item.count} campos)</option>)}
              </select>
            ) : <span className="subtle">{current ? `${current.name} (${current.count} campos)` : "O modelo padrão em Word ou PDF, com os campos a preencher grifados."}</span>}
            <button type="button" className="link" onClick={() => docxInput.current.click()}>{current || docx ? "Enviar outro modelo" : "Escolher o modelo"}</button>
          </span>
          {docx || current ? <CircleCheck size={18} className="ok" aria-hidden="true" /> : <Upload size={18} aria-hidden="true" />}
        </div>
      </div>
      <input ref={pdfInput} type="file" accept=".pdf,.doc,.docx,.odt,.rtf" multiple hidden onChange={(event) => { pick(event.target.files); event.target.value = ""; }} />
      <input ref={docxInput} type="file" accept=".docx,.doc,.odt,.rtf,.pdf" hidden onChange={(event) => { setDocx(event.target.files[0] ?? null); event.target.value = ""; }} />

      {pending ? (
        <form className="quick-pending" onSubmit={runOne}>
          <Callout tone="warning">
            Li <strong>{pending.header?.entidade || "o relatório"}</strong>{pending.year ? `, exercício ${pending.year}` : ""}. {pending.reason}
          </Callout>
          <ClientChoice clients={clients} options={pending.options} year={pending.year} busy={!!busy} />
        </form>
      ) : !rows && (
        <div className="quick-run">
          {busy ? <span className="subtle">{busy}</span> : <span className="subtle">A leitura não usa IA e os relatórios não ficam guardados, só os valores lidos.</span>}
          <Button variant="primary" icon={Wand2} loading={!!busy} disabled={!pdfs.length || (!docx && !current)} onClick={() => (many ? runMany() : runOne())}>
            {many ? `Preencher ${pdfs.length} notas` : "Preencher notas"}
          </Button>
        </div>
      )}
      {rows && <BatchPanel rows={rows} busy={busy} clients={clients} onRow={(key, row) => setRows((state) => ({ ...state, items: state.items.map((item) => (item.key === key ? row : item)) }))} onClear={() => { setRows(null); setPdfs([]); }} />}
      {current && !docx && current.pending > 0 && !rows && (
        <p className="subtle quick-note"><CircleAlert size={14} aria-hidden="true" /> O modelo tem {current.pending} trecho(s) que o sistema não reconheceu.{" "}
          <button type="button" className="link" onClick={() => setReviewing(current)}>Conferir</button></p>
      )}
      {managing && <ModelsManager onClose={() => { setManaging(false); list.reload(); }} />}
      {reviewing && <TemplateDialog id={reviewing.id} catalog={list.data.fields} onClose={() => setReviewing(null)} onSaved={() => { list.reload(); toast("Modelo salvo."); }} />}
    </Card>
  );
}

async function readReport(file, client, year) {
  const query = new URLSearchParams({ arquivo: file.name });
  if (client) query.set("cliente", client);
  if (year) query.set("ano", year);
  return api(`${NOTES}/ler?${query}`, { method: "POST", file });
}

// Lê um relatório do lote e já calcula o que ficou pronto no modelo.
async function fillRow(row, template, client, year) {
  try {
    const result = await readReport(row.file, client, year);
    if (!result.identified) return { ...row, state: "escolher", reason: result.reason, header: result.header, year: result.year, options: result.options };
    sessionStorage.setItem(CHOSEN + result.id, template);
    const fill = await api(`${NOTES}/${result.id}/preencher/${template}`);
    return { ...row, state: "pronto", id: result.id, client: result.client, year: result.year, created: result.created,
      ok: fill.count.ok, total: fill.fields.length, needs: fill.needs.length, warnings: result.warnings };
  } catch (failure) {
    return { ...row, state: "erro", reason: failure.message };
  }
}

// Escolha do cliente quando o cabeçalho não basta: os da carteira e, se houver, os de fora que combinam com o relatório.
function ClientChoice({ clients, options = [], year, busy }) {
  const thisYear = new Date().getFullYear();
  return (
    <div className="quick-choose">
      <Field label="Cliente">
        <select name="client" className="select" required defaultValue={options.length === 1 ? options[0].key : ""}>
          <option value="" disabled>Escolha o cliente</option>
          {options.length > 0 && (
            <optgroup label="Lidos do relatório (fora da carteira)">
              {options.map((option) => <option key={option.key} value={option.key}>{option.name}</option>)}
            </optgroup>
          )}
          <optgroup label="Sua carteira">
            {clients.map((client) => <option key={client.value} value={client.value}>{client.label}</option>)}
          </optgroup>
        </select>
      </Field>
      <Field label="Exercício">
        <select name="year" className="select" defaultValue={year ?? thisYear - 1}>
          {Array.from({ length: 7 }, (_, index) => thisYear - index).map((option) => <option key={option} value={option}>{option}</option>)}
        </select>
      </Field>
      <Button variant="primary" type="submit" icon={Wand2} loading={busy}>Preencher</Button>
    </div>
  );
}

function BatchPanel({ rows, busy, clients, onRow, onClear }) {
  const toast = useToast();
  const [saving, setSaving] = useState("");
  const [fixing, setFixing] = useState(null);
  const done = rows.items.filter((item) => item.state === "pronto");
  const complete = done.filter((item) => item.ok === item.total);

  const zip = async (format) => {
    setSaving(format);
    try {
      const response = await api(`${NOTES}/lote`, { method: "POST", body: { template: rows.template, documents: done.map((item) => item.id), format }, asResponse: true });
      const name = /filename="([^"]+)"/.exec(response.headers.get("Content-Disposition") ?? "")?.[1] ?? "notas.zip";
      const link = document.createElement("a");
      link.href = URL.createObjectURL(await response.blob());
      link.download = name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      toast(`Baixado: ${name}`);
    } catch (failure) {
      toast(failure.message, "error");
    } finally {
      setSaving("");
    }
  };
  const retry = async (event, row) => {
    event.preventDefault();
    const form = Object.fromEntries(new FormData(event.currentTarget));
    onRow(row.key, { ...row, state: "lendo" });
    onRow(row.key, await fillRow(row, rows.template, form.client, form.year));
    setFixing(null);
  };

  return (
    <div className="batch">
      <div className="batch-head">
        <span>
          <strong>{done.length} de {rows.items.length} preenchidas</strong>
          <span className="subtle"> · {complete.length} completas{done.length - complete.length ? `, ${done.length - complete.length} com algo a informar` : ""}{busy ? ` · ${busy}` : ""}</span>
        </span>
        <div className="row">
          {!busy && <Button size="sm" variant="ghost" onClick={onClear}>Novo lote</Button>}
          <Button icon={FileText} loading={saving === "pdf"} disabled={!done.length || !!busy || !!saving} onClick={() => zip("pdf")}>Todas em PDF (.zip)</Button>
          <Button variant="primary" icon={Download} loading={saving === "docx"} disabled={!done.length || !!busy || !!saving} onClick={() => zip("docx")}>Todas em Word (.zip)</Button>
        </div>
      </div>
      <ul className="plain-list batch-list">
        {rows.items.map((row) => (
          <li key={row.key} className="batch-row">
            <div className="batch-main">
              {row.state === "pronto" ? (row.ok === row.total ? <CircleCheck size={18} className="ok" aria-hidden="true" /> : <CircleAlert size={18} className="warn" aria-hidden="true" />)
                : row.state === "erro" || row.state === "escolher" ? <CircleAlert size={18} className="bad" aria-hidden="true" /> : <Sparkles size={18} className="subtle" aria-hidden="true" />}
              <span className="grow">
                <strong>{row.state === "pronto" ? `${row.client} · ${row.year}` : row.file.name}</strong>
                <span className="meta">
                  {row.state === "pronto" && `${row.file.name} · ${row.ok} de ${row.total} campos${row.needs ? ` · falta informar ${row.needs} item(ns)` : ""}${row.warnings?.length ? ` · ${row.warnings.join(" ")}` : ""}`}
                  {row.state === "fila" && "Na fila"}
                  {row.state === "lendo" && "Lendo…"}
                  {(row.state === "erro" || row.state === "escolher") && row.reason}
                </span>
              </span>
              {row.state === "pronto" && <Link className="btn sm" to={`/notas/${row.id}`}>{row.ok === row.total ? "Abrir" : "Completar"}</Link>}
              {row.state === "escolher" && fixing !== row.key && <Button size="sm" onClick={() => setFixing(row.key)}>Escolher cliente</Button>}
            </div>
            {fixing === row.key && (
              <form className="quick-pending" onSubmit={(event) => retry(event, row)}>
                <ClientChoice clients={clients} options={row.options} year={row.year} busy={row.state === "lendo"} />
              </form>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

// Modelos do grupo: lista, conferência dos campos e exclusão (fica fora do caminho principal).
function ModelsManager({ onClose }) {
  const toast = useToast();
  const list = useLoad(() => api(TEMPLATES));
  const [uploading, setUploading] = useState(false);
  const [editing, setEditing] = useState(null);
  const [removing, setRemoving] = useState(null);
  const templates = list.data?.templates ?? [];

  return (
    <Dialog title="Modelos do grupo" wide onClose={onClose}
      footer={<><Button icon={Upload} onClick={() => setUploading(true)}>Enviar modelo</Button><Button variant="primary" onClick={onClose}>Fechar</Button></>}>
      {list.loading && !list.data ? <LoadingCard lines={3} /> : templates.length === 0 ? (
        <Empty title="Nenhum modelo do grupo">O primeiro Word enviado no preenchimento vira o modelo do grupo.</Empty>
      ) : (
        <div className="stack">
          <p className="subtle">O preenchimento usa o modelo mais recente. Clique num modelo para ver como cada trecho grifado é preenchido.</p>
          <ul className="plain-list">
            {templates.map((item) => (
              <li key={item.id} className="list-item">
                <FileUp size={18} aria-hidden="true" />
                <button type="button" className="grow link-row" onClick={() => setEditing(item)}>
                  <strong>{item.name}</strong>
                  <span className="meta">{STATEMENTS[item.statement]} · {item.count} campos · {item.created_by_name || "—"} · {timeAgo(item.updated_at)}</span>
                </button>
                {item.pending > 0 && <Badge tone="warning">{item.pending} a conferir</Badge>}
                <IconButton label="Baixar o modelo original" icon={Download} onClick={() => download(`${TEMPLATES}/${item.id}/arquivo`).catch((failure) => toast(failure.message, "error"))} />
                {item.can_edit && <IconButton label="Excluir modelo" icon={Trash2} onClick={() => setRemoving(item)} />}
              </li>
            ))}
          </ul>
        </div>
      )}
      {uploading && <UploadDialog onClose={() => setUploading(false)} onDone={(item) => { setUploading(false); list.reload(); setEditing(item); }} />}
      {editing && <TemplateDialog id={editing.id} catalog={list.data.fields} onClose={() => setEditing(null)} onSaved={() => { list.reload(); toast("Modelo salvo."); }} />}
      {removing && <RemoveDialog item={removing} onClose={() => setRemoving(null)} onDone={() => { setRemoving(null); list.reload(); toast("Modelo excluído."); }} />}
    </Dialog>
  );
}

function UploadDialog({ onClose, onDone }) {
  const [file, setFile] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    const form = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    setError("");
    try {
      const query = new URLSearchParams({ nome: form.name, demonstrativo: form.statement, arquivo: file.name });
      onDone(await api(`${TEMPLATES}?${query}`, { method: "POST", file }));
    } catch (failure) {
      setError(failure.message);
      setBusy(false);
    }
  };

  return (
    <Dialog title="Enviar modelo do time" onClose={onClose}
      footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" type="submit" form="template-form" icon={Upload} loading={busy} disabled={!file}>Enviar</Button></>}>
      <form id="template-form" className="stack" onSubmit={submit}>
        <Field label="Arquivo do modelo (Word ou PDF)" hint="O modelo padrão, com os campos a preencher grifados com o marca-texto. No PDF, salve pelo Word para os grifos virem junto. Até 5 MB.">
          <input className="input" type="file" accept=".docx,.doc,.odt,.rtf,.pdf" required
            onChange={(event) => setFile(event.target.files[0] ?? null)} />
        </Field>
        <Field label="Nome do modelo">
          <input className="input" name="name" required maxLength={120} defaultValue="Notas do Balanço Financeiro" />
        </Field>
        <Field label="Demonstrativo">
          <select className="select" name="statement" defaultValue="bf">
            {Object.entries(STATEMENTS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </Field>
        <p className="subtle">Por enquanto o sistema lê o Balanço Financeiro (Anexo 13), em PDF ou Word. Nos outros demonstrativos, os campos usam a ficha da entidade e os dados informados.</p>
        {error && <Callout tone="danger">{error}</Callout>}
      </form>
    </Dialog>
  );
}

function RemoveDialog({ item, onClose, onDone }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const remove = async () => {
    setBusy(true);
    try {
      await api(`${TEMPLATES}/${item.id}`, { method: "DELETE" });
      onDone();
    } catch (failure) {
      toast(failure.message, "error");
      setBusy(false);
    }
  };
  return (
    <Dialog title="Excluir modelo" onClose={onClose}
      footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="danger" icon={Trash2} loading={busy} onClick={remove}>Excluir</Button></>}>
      <p>O modelo <strong>{item.name}</strong> sai do grupo, com a conferência dos campos e os ajustes feitos nas notas de cada cliente. Os Word já baixados não mudam.</p>
    </Dialog>
  );
}

// Campos do modelo: o trecho grifado no contexto e o conteúdo que o sistema vai colocar.
function TemplateDialog({ id, catalog, onClose, onSaved }) {
  const toast = useToast();
  const [item, setItem] = useState(null);
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(null);
  const [onlyPending, setOnlyPending] = useState(false);

  useEffect(() => {
    api(`${TEMPLATES}/${id}`).then((data) => {
      setItem(data);
      setForm({ name: data.name, statement: data.statement,
        fields: Object.fromEntries(data.fields.map((field) => [field.id, { content: field.content, reviewed: !!field.reviewed }])) });
    }, (failure) => { toast(failure.message, "error"); onClose(); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const readOnly = item && !item.can_edit;
  const set = (key, change) => setForm((state) => ({ ...state, fields: { ...state.fields, [key]: { ...state.fields[key], ...change } } }));
  const save = async () => {
    setBusy(true);
    try {
      const fields = Object.entries(form.fields).map(([key, value]) => ({ id: key, ...value }));
      await api(`${TEMPLATES}/${id}`, { method: "PUT", body: { name: form.name, statement: form.statement, fields } });
      onSaved();
      onClose();
    } catch (failure) {
      toast(failure.message, "error");
      setBusy(false);
    }
  };

  const visible = item?.fields.filter((field) => !onlyPending || (field.suggested === false && !form.fields[field.id].reviewed)) ?? [];
  let lastHeading = null;
  return (
    <Dialog title={item ? item.name : "Modelo do time"} wide onClose={onClose}
      footer={readOnly ? <Button onClick={onClose}>Fechar</Button> : <><Button onClick={onClose}>Cancelar</Button><Button variant="primary" icon={Save} loading={busy} disabled={!form} onClick={save}>Salvar modelo</Button></>}>
      {!item || !form ? <LoadingCard lines={6} /> : (
        <div className="stack">
          {readOnly && <Callout tone="info">Só quem enviou o modelo ({item.created_by_name}) ou a liderança do grupo altera a conferência. Você pode usá-lo nas suas notas.</Callout>}
          {!readOnly && (
            <div className="team-form">
              <Field label="Nome"><input className="input" maxLength={120} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></Field>
              <Field label="Demonstrativo">
                <select className="select" value={form.statement} onChange={(event) => setForm({ ...form, statement: event.target.value })}>
                  {Object.entries(STATEMENTS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                </select>
              </Field>
            </div>
          )}
          <div className="row" style={{ justifyContent: "space-between" }}>
            <p className="subtle" style={{ margin: 0 }}>{item.fields.length} trechos grifados. Use campos como {"{{bfa.receita_orcamentaria}}"}; texto fixo também vale. “Conferir” = o sistema não reconheceu o trecho.</p>
            <label className="row subtle" style={{ gap: 6 }}><input type="checkbox" checked={onlyPending} onChange={(event) => setOnlyPending(event.target.checked)} /> Só a conferir</label>
          </div>
          {visible.length === 0 && <Empty title="Nada a conferir">Todos os trechos foram reconhecidos ou conferidos.</Empty>}
          <ol className="team-fields">
            {visible.map((field) => {
              const value = form.fields[field.id];
              const [label, tone] = value.reviewed ? ["Conferido", "success"] : SUGGESTED[String(field.suggested)];
              const showHeading = field.heading !== lastHeading;
              lastHeading = field.heading;
              return (
                <Fragment key={field.id}>
                  {showHeading && <li className="team-heading">{field.heading || "Início do documento"}</li>}
                  <li className="team-field">
                    <div className="team-field-context">
                      <Context field={field} />
                      <Badge tone={tone}>{label}</Badge>
                    </div>
                    <div className="team-field-edit">
                      {field.kind === "lista" ? (
                        <textarea className="textarea" rows={3} maxLength={8000} readOnly={readOnly} value={value.content} aria-label={`Conteúdo do campo ${field.id}`} onChange={(event) => set(field.id, { content: event.target.value })} />
                      ) : (
                        <input className="input" maxLength={8000} readOnly={readOnly} value={value.content} aria-label={`Conteúdo do campo ${field.id}`} onChange={(event) => set(field.id, { content: event.target.value })} />
                      )}
                      {!readOnly && <IconButton label="Inserir campo" icon={Braces} onClick={() => setPicking(field.id)} />}
                      {!readOnly && <label className="row subtle team-check"><input type="checkbox" checked={value.reviewed} onChange={(event) => set(field.id, { reviewed: event.target.checked })} /> Conferido</label>}
                    </div>
                  </li>
                </Fragment>
              );
            })}
          </ol>
        </div>
      )}
      {picking && <FieldPicker catalogOnly title="Inserir campo no modelo" support={{ fields: catalog, tables: [] }} onClose={() => setPicking(null)}
        onPick={(token) => { set(picking, { content: `${form.fields[picking].content}${token}`.trimStart() }); setPicking(null); }} />}
    </Dialog>
  );
}

function Context({ field }) {
  const where = [field.row, field.column].filter(Boolean).join(" · ");
  return (
    <p className="team-context">
      {where && <span className="subtle">{where}: </span>}
      {field.before && <span className="subtle">…{field.before.slice(-80)} </span>}
      <mark>{field.placeholder || "(vazio)"}</mark>
      {field.after && <span className="subtle"> {field.after.slice(0, 60)}…</span>}
    </p>
  );
}

// ---------- Notas de um cliente no modelo do time ----------

export function TeamFill({ doc, onDoc }) {
  const list = useLoad(() => api(TEMPLATES));
  const [chosen, setChosen] = useState(() => sessionStorage.getItem(CHOSEN + doc.id));
  const templates = list.data?.templates ?? [];
  const template = templates.some((item) => item.id === chosen) ? chosen : latest(templates)?.id;
  const choose = (id) => { sessionStorage.setItem(CHOSEN + doc.id, id); setChosen(id); };

  if (list.loading && !list.data) return <LoadingCard lines={5} />;
  if (list.error) return <Card><Empty title="Não foi possível carregar os modelos">{list.error.message}</Empty></Card>;
  if (!templates.length) {
    return (
      <Card>
        <Empty title="O grupo ainda não tem modelo">
          Na página inicial das Notas explicativas, envie o relatório (PDF ou Word) junto com o Word padrão do time.
        </Empty>
      </Card>
    );
  }
  return <FillView key={template} doc={doc} onDoc={onDoc} templates={templates} template={template} onTemplate={choose} />;
}

function FillView({ doc, onDoc, templates, template, onTemplate }) {
  const toast = useToast();
  const [data, setData] = useState(null);
  const path = `${NOTES}/${doc.id}/preencher/${template}`;

  useEffect(() => {
    api(path).then(setData, (failure) => toast(failure.message, "error"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, doc.updated_at]);

  const [saving, setSaving] = useState("");
  const save = async (format) => {
    setSaving(format);
    try {
      toast(`Baixado: ${await download(`${path}/${format}`)}`);
    } catch (failure) {
      toast(failure.message, "error");
    } finally {
      setSaving("");
    }
  };

  if (!data) return <LoadingCard lines={6} />;
  const inputs = data.needs.filter((item) => item.source !== "pdf");
  const warnings = data.needs.filter((item) => item.source === "pdf");
  const ready = data.count.ok === data.fields.length;
  return (
    <div className="stack">
      <Card>
        <div className="fill-head">
          <div className="fill-status">
            {ready ? <CircleCheck size={28} className="ok" aria-hidden="true" /> : <Sparkles size={28} className="warn" aria-hidden="true" />}
            <div>
              <strong>{ready ? "Notas prontas" : `${data.count.ok} de ${data.fields.length} campos preenchidos`}</strong>
              <span className="subtle">
                {ready ? "Todos os campos grifados do modelo foram preenchidos." : "Informe abaixo o que o relatório não traz. O que faltar sai grifado no Word."}
              </span>
            </div>
          </div>
          <div className="row">
            {templates.length > 1 && (
              <select className="select" aria-label="Modelo do time" value={template} onChange={(event) => onTemplate(event.target.value)}>
                {templates.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            )}
            <Button icon={FileText} loading={saving === "pdf"} onClick={() => save("pdf")}>Baixar PDF</Button>
            <Button variant="primary" icon={Download} loading={saving === "docx"} onClick={() => save("docx")}>Baixar Word</Button>
          </div>
        </div>
        <ReportLine doc={doc} onDoc={onDoc} />
      </Card>

      {(inputs.length > 0 || warnings.length > 0) && <NeedsCard doc={doc} inputs={inputs} warnings={warnings} onDoc={onDoc} />}

      <details className="card fill-details">
        <summary>Conferir campo a campo ({data.fields.length}){data.count.completar ? ` · ${data.count.completar} com valor faltando` : ""}</summary>
        <FieldList doc={doc} data={data} path={path} onData={setData} />
      </details>
    </div>
  );
}

// Linha do relatório lido: arquivo, entidade, exercício, somas e troca do relatório.
function ReportLine({ doc, onDoc }) {
  const toast = useToast();
  const input = useRef(null);
  const [busy, setBusy] = useState(false);
  const bf = doc.sources?.bf;
  const failed = (bf?.checks ?? []).filter((item) => item.status === "divergente");
  const values = useMemo(() => {
    const byKey = Object.fromEntries(doc.support.fields.map((field) => [field.key, field]));
    return doc.support.fields.filter((field) => field.group === "Balanço Financeiro (PDF)" && /^bfa\.[a-z_]+$/.test(field.key) && field.key !== "bfa.variacao_saldo")
      .map((field) => ({ ...field, previous: byKey[`${field.key}.anterior`]?.text }))
      .filter((field) => field.text !== null || field.previous);
  }, [doc.support.fields]);

  const linked = doc.support.linked;
  const send = async (file, fromAnalysis = false) => {
    if (!file && !fromAnalysis) return;
    setBusy(true);
    try {
      const result = fromAnalysis
        ? await api(`${NOTES}/${doc.id}/bf/analise`, { method: "POST" })
        : await api(`${NOTES}/${doc.id}/bf?${new URLSearchParams({ arquivo: file.name })}`, { method: "POST", file });
      onDoc(result);
      result.warnings.forEach((text) => toast(text, "error"));
      if (!result.warnings.length) toast("Relatório lido.");
    } catch (failure) {
      toast(failure.message, "error");
    } finally {
      setBusy(false);
      input.current.value = "";
    }
  };

  return (
    <div className="fill-report">
      <input ref={input} type="file" accept=".pdf,.doc,.docx,.odt,.rtf" hidden onChange={(event) => send(event.target.files[0])} />
      {!bf ? (
        <Callout tone="info">
          Este documento ainda não tem relatório.{" "}
          {linked?.pdfs > 0 && <Button size="sm" variant="primary" icon={FileSpreadsheet} loading={busy} onClick={() => send(null, true)}>Usar o PDF da análise de balanços</Button>}{" "}
          <Button size="sm" icon={FileUp} loading={busy} onClick={() => input.current.click()}>Enviar relatório</Button>
        </Callout>
      ) : (
        <>
          <p className="row" style={{ gap: 8, margin: 0 }}>
            <FileText size={16} aria-hidden="true" />
            <span className="grow"><strong>{bf.file_name}</strong> <span className="subtle">· {bf.header?.entidade}{bf.header?.exercicio ? ` · ${bf.header.exercicio}` : ""} · lido {formatDateTime(bf.read_at)}</span></span>
            <Button size="sm" variant="ghost" icon={FileUp} loading={busy} onClick={() => input.current.click()}>Trocar relatório</Button>
          </p>
          {failed.length > 0 ? (
            <Callout tone="warning">
              <strong>Somas do relatório que não fecham</strong>
              <ul className="team-checks">
                {failed.map((item) => <li key={`${item.title}-${item.column}`}>{item.title} ({item.column === "atual" ? doc.year : doc.year - 1}): diferença de {decimal.format(item.difference)}</li>)}
              </ul>
              Confira o relatório no sistema contábil antes de publicar.
            </Callout>
          ) : (
            <p className="row subtle" style={{ gap: 6, margin: 0 }}><CircleCheck size={16} className="ok" aria-hidden="true" /> Somas conferidas: totais, receita e despesa por fonte, extraorçamentários e saldos.</p>
          )}
          <details>
            <summary>Valores lidos do relatório ({values.length})</summary>
            <table className="table compact">
              <thead><tr><th>Linha</th><th className="r">{doc.year}</th><th className="r">{doc.year - 1}</th></tr></thead>
              <tbody>
                {values.map((field) => (
                  <tr key={field.key}><td>{field.label.replace(/ \(\d{4}\)$/, "")}</td><td className="r num">{field.text ?? "—"}</td><td className="r num">{field.previous ?? "—"}</td></tr>
                ))}
              </tbody>
            </table>
          </details>
        </>
      )}
      {linked && <AnalysisChecks linked={linked} />}
    </div>
  );
}

// Conferências entre demonstrativos da análise de balanços do mesmo cliente e exercício.
function AnalysisChecks({ linked }) {
  const { checks, status } = linked;
  const link = <Link to={`/balancos/${linked.id}`}>Abrir a análise</Link>;
  if (status !== "concluida" || !checks.total) {
    return <p className="row subtle" style={{ gap: 6, margin: 0 }}><FileSpreadsheet size={16} aria-hidden="true" /> Há uma análise de balanços deste cliente ainda não concluída. {link}</p>;
  }
  if (!checks.failed.length) {
    return <p className="row subtle" style={{ gap: 6, margin: 0 }}><CircleCheck size={16} className="ok" aria-hidden="true" /> Análise de balanços: {checks.ok} de {checks.total} conferências entre demonstrativos fecham{checks.attention ? `, ${checks.attention} pedem atenção` : ""}. {link}</p>;
  }
  return (
    <Callout tone="warning">
      <strong>Conferências da análise de balanços que não fecham</strong>
      <ul className="team-checks">
        {checks.failed.map((item) => <li key={item.title}>{item.title}{item.statements?.length ? ` (${item.statements.join(" × ")})` : ""}</li>)}
      </ul>
      Vale explicar a diferença nas notas ou corrigir o demonstrativo. {link}
    </Callout>
  );
}

// O que o relatório não traz: só os campos que o modelo pede e estão vazios.
function NeedsCard({ doc, inputs, warnings, onDoc }) {
  const toast = useToast();
  const [form, setForm] = useState(() => Object.fromEntries(inputs.map((item) => [item.key, ""])));
  const [busy, setBusy] = useState(false);
  const values = inputs.filter((item) => item.source === "dados");
  const texts = inputs.filter((item) => item.source === "ficha");
  const invalid = values.some((item) => Number.isNaN(parseAmount(form[item.key] ?? "")));
  const filled = Object.values(form).some((text) => text.trim());

  const save = async () => {
    setBusy(true);
    try {
      const dados = Object.fromEntries(values.filter((item) => form[item.key].trim()).map((item) => [item.key, parseAmount(form[item.key])]));
      const ficha = Object.fromEntries(inputs.filter((item) => item.source === "ficha" && form[item.key].trim()).map((item) => [item.key, form[item.key].trim()]));
      let next = doc;
      if (Object.keys(dados).length) {
        next = await api(`${NOTES}/${doc.id}/dados`, { method: "PUT", body: { values: { ...(doc.sources?.dados ?? {}), ...dados } } });
      }
      if (Object.keys(ficha).length) {
        await api(`${NOTES}/${doc.id}/ficha`, { method: "PUT", body: { profile: { ...doc.profile, ...ficha } } });
        next = await api(`${NOTES}/${doc.id}`);
      }
      onDoc(next);
      toast("Informações salvas e notas preenchidas de novo.");
    } catch (failure) {
      toast(failure.message, "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title="Falta informar" description="Só o que o modelo pede e o relatório não traz."
      action={inputs.length > 0 && <Button variant="primary" icon={Save} loading={busy} disabled={!filled || invalid} onClick={save}>Salvar e preencher</Button>}>
      {values.length > 0 && (
        <section className="needs-section">
          <h3>Valores que não estão no relatório</h3>
          <p className="subtle">Em reais, como 1.234.567,89. Nas deduções do FUNDEB, as que ficarem vazias contam como zero e o total é a soma.</p>
          <div className="needs-grid values">
            {values.map((item) => (
              <Field key={item.key} label={item.label.replace("Dedução para o FUNDEB: ", "FUNDEB · ")}>
                <input className="input num" inputMode="decimal" value={form[item.key]} aria-invalid={Number.isNaN(parseAmount(form[item.key])) || undefined}
                  onChange={(event) => setForm({ ...form, [item.key]: event.target.value })} />
              </Field>
            ))}
          </div>
        </section>
      )}
      {texts.length > 0 && (
        <section className="needs-section">
          <h3>Dados da entidade</h3>
          <p className="subtle">Preenchidos uma vez: passam para o exercício seguinte deste cliente.</p>
          <div className="needs-grid">
            {texts.map((item) => (
              <Field key={item.key} label={item.label} hint={item.kind === "lista" ? "Um por linha." : item.hint} className={item.kind === "lista" ? "wide" : ""}>
                {item.kind === "lista" ? (
                  <textarea className="textarea" rows={3} value={form[item.key]} onChange={(event) => setForm({ ...form, [item.key]: event.target.value })} />
                ) : (
                  <input className="input" value={form[item.key]} onChange={(event) => setForm({ ...form, [item.key]: event.target.value })} />
                )}
              </Field>
            ))}
          </div>
        </section>
      )}
      {invalid && <small className="error">Use o formato 1.234.567,89</small>}
      {warnings.length > 0 && (
        <Callout tone="warning">
          {warnings.map((item) => item.label).join("; ")}. Esses campos saem grifados no Word.
        </Callout>
      )}
    </Card>
  );
}

function FieldList({ doc, data, path, onData }) {
  const toast = useToast();
  const [editing, setEditing] = useState(null);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);

  const store = async (id, text) => {
    setBusy(true);
    try {
      const overrides = Object.fromEntries(data.fields.filter((field) => field.override !== null && field.id !== id).map((field) => [field.id, field.override]));
      if (text !== null) overrides[id] = text;
      onData(await api(path, { method: "PUT", body: { overrides } }));
      setEditing(null);
    } catch (failure) {
      toast(failure.message, "error");
    } finally {
      setBusy(false);
    }
  };

  let lastHeading = null;
  return (
    <>
      <p className="subtle">Ajuste um campo só neste cliente pelo lápis. Para mudar em todos os clientes, ajuste o modelo em “Modelos do grupo”.</p>
      <ol className="team-fields">
        {data.fields.map((field) => {
          const [label, tone] = FILL[field.status];
          const showHeading = field.heading !== lastHeading;
          lastHeading = field.heading;
          return (
            <Fragment key={field.id}>
              {showHeading && <li className="team-heading">{field.heading || "Início do documento"}</li>}
              <li className="team-field">
                <div className="team-field-context">
                  <Context field={field} />
                  <span className="row" style={{ gap: 6 }}>
                    {field.override !== null && <Badge tone="info">Ajustado</Badge>}
                    <Badge tone={tone}>{label}</Badge>
                  </span>
                </div>
                {editing?.id === field.id ? (
                  <div className="team-field-edit">
                    <textarea className="textarea" rows={field.kind === "lista" ? 4 : 2} maxLength={8000} value={editing.text} autoFocus aria-label="Texto do campo"
                      onChange={(event) => setEditing({ ...editing, text: event.target.value })} />
                    <div className="row">
                      <IconButton label="Inserir campo" icon={Braces} onClick={() => setPicking(true)} />
                      <Button size="sm" onClick={() => setEditing(null)}>Cancelar</Button>
                      <Button size="sm" variant="primary" icon={Save} loading={busy} onClick={() => store(field.id, editing.text)}>Aplicar</Button>
                    </div>
                  </div>
                ) : (
                  <div className="team-field-result">
                    <p className={field.status === "ok" ? "" : "pending"}>{field.text.split("\n").map((line, index) => <Fragment key={index}>{index > 0 && <br />}{line}</Fragment>)}</p>
                    <div className="row">
                      {field.override !== null && <IconButton label="Voltar ao texto do modelo" icon={RotateCcw} onClick={() => store(field.id, null)} />}
                      <IconButton label="Ajustar neste cliente" icon={PenLine} onClick={() => setEditing({ id: field.id, text: field.override ?? field.content })} />
                    </div>
                  </div>
                )}
              </li>
            </Fragment>
          );
        })}
      </ol>
      {picking && <FieldPicker support={{ ...doc.support, tables: [] }} title="Inserir campo" onClose={() => setPicking(false)}
        onPick={(token) => { setEditing((state) => ({ ...state, text: `${state.text}${token}` })); setPicking(false); }} />}
    </>
  );
}
