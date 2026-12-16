// Modelos do time: o Word padrão de notas explicativas com os campos a preencher grifados. O time envia o modelo uma
// vez e confere o que o sistema sugeriu para cada trecho grifado; em cada cliente e exercício, envia o demonstrativo
// em PDF (lido sem IA), informa o que não está nele e baixa o Word preenchido. O que falta continua grifado.
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import {
  Braces, CircleAlert, CircleCheck, Download, FileText, FileUp, PenLine, RotateCcw, Save, Settings2, Trash2, Upload,
} from "lucide-react";
import { api, download } from "../api.js";
import {
  Badge, Button, Callout, Card, Dialog, Empty, Field, IconButton, LoadingCard, formatDateTime, timeAgo, useLoad,
  useToast,
} from "../components/ui.jsx";
import { FieldPicker, NOTES, decimal, parseAmount } from "./BalanceNotes.jsx";

export const TEMPLATES = "/api/notas-modelos";
const STATEMENTS = {
  bf: "Balanço Financeiro", bp: "Balanço Patrimonial", bo: "Balanço Orçamentário", dvp: "DVP", dfc: "DFC", geral: "Geral",
};
const SUGGESTED = { true: ["Reconhecido", "success"], padrao: ["Texto padrão", "neutral"], false: ["Conferir", "warning"] };
const FILL = { ok: ["Pronto", "success"], completar: ["Falta valor", "danger"], conferir: ["Conferir no modelo", "warning"] };

// ---------- Lista de modelos (página inicial das notas) ----------

export function TemplatesCard() {
  const toast = useToast();
  const list = useLoad(() => api(TEMPLATES));
  const [uploading, setUploading] = useState(false);
  const [editing, setEditing] = useState(null);
  const [removing, setRemoving] = useState(null);

  if (list.loading && !list.data) return <LoadingCard lines={3} />;
  if (list.error) return <Card title="Modelos do time"><Empty title="Não foi possível carregar os modelos">{list.error.message}</Empty></Card>;
  const { templates, fields } = list.data;

  return (
    <Card flush title="Modelos do time"
      description="O Word que o grupo já usa, com os campos a preencher grifados (marca-texto). Enviado uma vez, serve para todos os clientes do grupo."
      action={<Button icon={Upload} onClick={() => setUploading(true)}>Enviar modelo</Button>}>
      {templates.length === 0 ? (
        <Empty title="Nenhum modelo do time" action={<Button variant="primary" icon={Upload} onClick={() => setUploading(true)}>Enviar modelo</Button>}>
          Envie o .docx padrão do grupo. Cada trecho grifado vira um campo, e o sistema sugere de onde vem o valor.
        </Empty>
      ) : (
        <div className="table-wrap">
          <table className="table responsive">
            <thead><tr><th>Modelo</th><th>Demonstrativo</th><th className="r">Campos</th><th>Atualizado</th><th className="r">Ações</th></tr></thead>
            <tbody>
              {templates.map((item) => (
                <tr key={item.id} className="clickable" onClick={() => setEditing(item)}>
                  <td className="primary-cell"><strong>{item.name}</strong><span>{item.file_name} · enviado por {item.created_by_name || "—"}</span></td>
                  <td data-label="Demonstrativo">{STATEMENTS[item.statement]}</td>
                  <td data-label="Campos" className="r">
                    {item.count}{item.pending > 0 && <> <Badge tone="warning">{item.pending} a conferir</Badge></>}
                  </td>
                  <td data-label="Atualizado" className="subtle">{timeAgo(item.updated_at)}{item.updated_by_name ? ` · ${item.updated_by_name}` : ""}</td>
                  <td data-label="Ações" className="r" onClick={(event) => event.stopPropagation()}>
                    <IconButton label="Baixar o modelo original" icon={Download} onClick={() => download(`${TEMPLATES}/${item.id}/arquivo`).catch((failure) => toast(failure.message, "error"))} />
                    {item.can_edit && <IconButton label="Excluir modelo" icon={Trash2} onClick={() => setRemoving(item)} />}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {uploading && <UploadDialog onClose={() => setUploading(false)} onDone={(item) => { setUploading(false); list.reload(); setEditing(item); }} />}
      {editing && <TemplateDialog id={editing.id} catalog={fields} onClose={() => setEditing(null)} onSaved={() => { list.reload(); toast("Modelo salvo. Vale para os próximos preenchimentos do grupo."); }} />}
      {removing && <RemoveDialog item={removing} onClose={() => setRemoving(null)} onDone={() => { setRemoving(null); list.reload(); toast("Modelo excluído."); }} />}
    </Card>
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
        <Field label="Arquivo do Word (.docx)" hint="O modelo padrão, com os campos a preencher grifados com o marca-texto. Até 5 MB.">
          <input className="input" type="file" accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document" required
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
        <p className="subtle">Por enquanto o sistema lê o Balanço Financeiro (Anexo 13) em PDF. Nos outros demonstrativos, os campos usam a ficha da entidade e os dados informados.</p>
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

// ---------- Preenchimento num documento de notas ----------

export function TeamFill({ doc, onDoc }) {
  const list = useLoad(() => api(TEMPLATES));
  const [chosen, setChosen] = useState(null);
  const templates = list.data?.templates ?? [];
  const template = chosen ?? templates.find((item) => item.statement === "bf")?.id ?? templates[0]?.id;

  if (list.loading && !list.data) return <LoadingCard lines={5} />;
  if (list.error) return <Card><Empty title="Não foi possível carregar os modelos">{list.error.message}</Empty></Card>;
  if (!templates.length) {
    return (
      <Card>
        <Empty title="O grupo ainda não enviou um modelo">
          Na página inicial das Notas explicativas, em “Modelos do time”, envie o Word padrão com os campos grifados. Depois volte aqui para preencher.
        </Empty>
      </Card>
    );
  }
  return (
    <div className="stack">
      <div className="team-sources">
        <BfCard doc={doc} onDoc={onDoc} />
        <DataCard doc={doc} onDoc={onDoc} />
      </div>
      <FillCard key={template} doc={doc} templates={templates} template={template} onTemplate={setChosen} />
    </div>
  );
}

function BfCard({ doc, onDoc }) {
  const toast = useToast();
  const input = useRef(null);
  const [busy, setBusy] = useState(false);
  const [warnings, setWarnings] = useState([]);
  const bf = doc.sources?.bf;
  const values = useMemo(() => {
    const byKey = Object.fromEntries(doc.support.fields.map((field) => [field.key, field]));
    return doc.support.fields.filter((field) => field.group === "Balanço Financeiro (PDF)" && /^bfa\.[a-z_]+$/.test(field.key) && field.key !== "bfa.variacao_saldo")
      .map((field) => ({ ...field, previous: byKey[`${field.key}.anterior`]?.text }))
      .filter((field) => field.text !== null || field.previous);
  }, [doc.support.fields]);
  const failed = (bf?.checks ?? []).filter((item) => item.status === "divergente");

  const send = async (file) => {
    if (!file) return;
    setBusy(true);
    try {
      const result = await api(`${NOTES}/${doc.id}/bf?${new URLSearchParams({ arquivo: file.name })}`, { method: "POST", file });
      setWarnings(result.warnings);
      onDoc(result);
      toast(result.profile_added.length ? "Balanço lido. Gestor e contador das assinaturas foram para a ficha." : "Balanço lido.");
    } catch (failure) {
      toast(failure.message, "error");
    } finally {
      setBusy(false);
      input.current.value = "";
    }
  };
  const remove = async () => {
    try {
      await api(`${NOTES}/${doc.id}/bf`, { method: "DELETE" });
      setWarnings([]);
      onDoc(await api(`${NOTES}/${doc.id}`));
    } catch (failure) {
      toast(failure.message, "error");
    }
  };

  return (
    <Card title="1. Balanço Financeiro em PDF"
      description="O Anexo 13 como sai do sistema contábil. É lido sem IA, pela posição do texto; o PDF não fica guardado, só os valores."
      action={<div className="row">
        {bf && <IconButton label="Remover os valores lidos" icon={Trash2} onClick={remove} />}
        <Button icon={FileUp} loading={busy} onClick={() => input.current.click()}>{bf ? "Enviar outro" : "Enviar PDF"}</Button>
      </div>}>
      <input ref={input} type="file" accept=".pdf,application/pdf" hidden onChange={(event) => send(event.target.files[0])} />
      {!bf ? (
        <p className="subtle">Sem o PDF, os campos do balanço ficam grifados no Word como “Falta valor”.</p>
      ) : (
        <div className="stack">
          <p className="row" style={{ gap: 8 }}>
            <FileText size={16} aria-hidden="true" />
            <span><strong>{bf.file_name}</strong> <span className="subtle">· {bf.header?.entidade || "entidade não identificada"}{bf.header?.exercicio ? ` · exercício ${bf.header.exercicio}` : ""} · lido {formatDateTime(bf.read_at)}</span></span>
          </p>
          {warnings.map((text) => <Callout key={text} tone="warning">{text}</Callout>)}
          {failed.length > 0 ? (
            <Callout tone="warning">
              <strong>Somas do demonstrativo que não fecham</strong>
              <ul className="team-checks">
                {failed.map((item) => <li key={`${item.title}-${item.column}`}>{item.title} ({item.column === "atual" ? doc.year : doc.year - 1}): diferença de {decimal.format(item.difference)}</li>)}
              </ul>
              Confira o PDF com o sistema contábil antes de publicar.
            </Callout>
          ) : (
            <p className="row subtle" style={{ gap: 6 }}><CircleCheck size={16} className="ok" aria-hidden="true" /> Totais, receita e despesa por fonte, extraorçamentários e saldos conferem.</p>
          )}
          <details>
            <summary>Valores lidos ({values.length})</summary>
            <table className="table compact">
              <thead><tr><th>Linha</th><th className="r">{doc.year}</th><th className="r">{doc.year - 1}</th></tr></thead>
              <tbody>
                {values.map((field) => (
                  <tr key={field.key}><td>{field.label.replace(/ \(\d{4}\)$/, "")}</td><td className="r num">{field.text ?? "—"}</td><td className="r num">{field.previous ?? "—"}</td></tr>
                ))}
              </tbody>
            </table>
          </details>
        </div>
      )}
    </Card>
  );
}

function DataCard({ doc, onDoc }) {
  const toast = useToast();
  const stored = doc.sources?.dados ?? {};
  const initial = useMemo(() => Object.fromEntries(doc.support.data_fields.map(({ key }) => [key, stored[key] === undefined ? "" : decimal.format(stored[key])])),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [doc.sources?.dados, doc.support.data_fields]);
  const [form, setForm] = useState(initial);
  const [busy, setBusy] = useState(false);
  useEffect(() => setForm(initial), [initial]);
  const invalid = Object.values(form).some((text) => Number.isNaN(parseAmount(text)));
  const dirty = JSON.stringify(form) !== JSON.stringify(initial);

  const save = async () => {
    setBusy(true);
    try {
      const values = Object.fromEntries(Object.entries(form).map(([key, text]) => [key, parseAmount(text)]));
      onDoc(await api(`${NOTES}/${doc.id}/dados`, { method: "PUT", body: { values } }));
      toast("Dados salvos.");
    } catch (failure) {
      toast(failure.message, "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title="2. Dados que não estão no PDF"
      description="Deduções para o FUNDEB e saldos sem uso de caixa. O total do FUNDEB é a soma, se ficar vazio; os saldos vazios contam como zero."
      action={<Button variant="primary" icon={Save} loading={busy} disabled={!dirty || invalid} onClick={save}>Salvar</Button>}>
      <div className="team-data">
        {doc.support.data_fields.map(({ key, label }) => (
          <label key={key} className="team-data-row">
            <span>{label.replace("Dedução para o FUNDEB: ", "FUNDEB · ").replace("Deduções para o FUNDEB: ", "FUNDEB · ")}</span>
            <input className="input num" inputMode="decimal" value={form[key] ?? ""} aria-invalid={Number.isNaN(parseAmount(form[key] ?? "")) || undefined}
              onChange={(event) => setForm({ ...form, [key]: event.target.value })} />
          </label>
        ))}
      </div>
      {invalid && <small className="error">Use o formato 1.234.567,89</small>}
    </Card>
  );
}

function FillCard({ doc, templates, template, onTemplate }) {
  const toast = useToast();
  const [data, setData] = useState(null);
  const [editing, setEditing] = useState(null);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState("todos");
  const path = `${NOTES}/${doc.id}/preencher/${template}`;

  useEffect(() => {
    api(path).then(setData, (failure) => toast(failure.message, "error"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, doc.updated_at]);

  const store = async (id, text) => {
    setBusy(true);
    try {
      const overrides = Object.fromEntries(data.fields.filter((field) => field.override !== null && field.id !== id).map((field) => [field.id, field.override]));
      if (text !== null) overrides[id] = text;
      setData(await api(path, { method: "PUT", body: { overrides } }));
      setEditing(null);
    } catch (failure) {
      toast(failure.message, "error");
    } finally {
      setBusy(false);
    }
  };
  const save = async () => {
    try {
      toast(`Baixado: ${await download(`${path}/docx`)}`);
    } catch (failure) {
      toast(failure.message, "error");
    }
  };

  if (!data) return <LoadingCard lines={6} />;
  const shown = data.fields.filter((field) => filter === "todos" || field.status !== "ok");
  let lastHeading = null;
  return (
    <Card title="3. Notas no modelo do time"
      description="Cada trecho grifado com o texto final deste cliente e exercício. Ajuste o que precisar só aqui; para mudar para todos os clientes, ajuste o modelo."
      action={<div className="row">
        {templates.length > 1 && (
          <select className="select" aria-label="Modelo" value={template} onChange={(event) => onTemplate(event.target.value)}>
            {templates.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        )}
        <Button variant="primary" icon={Download} onClick={save}>Baixar Word</Button>
      </div>}>
      <div className="row team-summary">
        <Badge tone="success">{data.count.ok} prontos</Badge>
        {data.count.completar > 0 && <Badge tone="danger">{data.count.completar} com valor faltando</Badge>}
        {data.count.conferir > 0 && <Badge tone="warning">{data.count.conferir} a conferir no modelo</Badge>}
        <span className="grow" />
        <div className="segmented" role="group" aria-label="Mostrar">
          <button type="button" aria-pressed={filter === "todos"} onClick={() => setFilter("todos")}>Todos</button>
          <button type="button" aria-pressed={filter === "pendentes"} onClick={() => setFilter("pendentes")}>Pendentes</button>
        </div>
      </div>
      {data.count.ok < data.fields.length && <p className="subtle">O que não está pronto sai grifado no Word, para completar lá.</p>}
      {shown.length === 0 && <Empty title="Tudo pronto">Todos os campos têm valor. Baixe o Word.</Empty>}
      <ol className="team-fields">
        {shown.map((field) => {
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
                {field.missing.length > 0 && <small className="subtle"><CircleAlert size={12} aria-hidden="true" /> Falta: {field.missing.join(", ")}</small>}
              </li>
            </Fragment>
          );
        })}
      </ol>
      {picking && <FieldPicker support={{ ...doc.support, tables: [] }} title="Inserir campo" onClose={() => setPicking(false)}
        onPick={(token) => { setEditing((state) => ({ ...state, text: `${state.text}${token}` })); setPicking(false); }} />}
      <p className="subtle team-foot"><Settings2 size={14} aria-hidden="true" /> Modelo atualizado {formatDateTime(data.template.updated_at)}. Ficha da entidade (nome, endereço, gestor, contador, consolidação) na aba Ficha.</p>
    </Card>
  );
}
