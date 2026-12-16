// Notas explicativas: ferramenta própria, separada da Análise de balanços. Um documento por cliente e exercício, com
// a ficha da entidade (informações qualitativas), os valores (puxados da análise do mesmo cliente ou digitados aqui),
// as notas pelos modelos do setor público e a conferência do que falta para publicar. Funciona sem IA.
import { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft, CalendarClock, CircleAlert, CircleCheck, CircleX, ClipboardCheck, FileSpreadsheet, FileText,
  LayoutTemplate, Plus, RefreshCw, Save, Trash2,
} from "lucide-react";
import { api } from "../api.js";
import { useProfile } from "../App.jsx";
import { Link, useRouter } from "../router.jsx";
import {
  Badge, Button, Callout, Card, Dialog, Empty, Field, IconButton, LoadingCard, formatCnpj, formatDateTime, timeAgo,
  useLoad, useToast,
} from "../components/ui.jsx";
import { ModelsDialog, NOTES, NotesEditor, StartDialog, Values } from "./BalanceNotes.jsx";
import { TeamFill, TemplatesCard } from "./TeamTemplates.jsx";

const SOURCE = { analise: ["Da análise de balanços", "info"], manual: ["Digitados nas notas", "neutral"] };
const REVIEW = {
  ok: ["Em ordem", "success", CircleCheck],
  atencao: ["Recomendado", "warning", CircleAlert],
  pendente: ["Pendente", "danger", CircleX],
};

export default function Notes() {
  const { path } = useRouter();
  const id = path.split("/")[2];
  return id ? <Detail key={id} id={id} /> : <List />;
}

// ---------- Lista ----------

function List() {
  const toast = useToast();
  const { navigate } = useRouter();
  const list = useLoad(() => api(NOTES));
  const [creating, setCreating] = useState(false);
  const [removing, setRemoving] = useState(null);

  if (list.loading && !list.data) return <div className="page"><LoadingCard lines={6} /></div>;
  if (list.error) {
    return (
      <div className="page">
        <header className="page-head"><div><h1>Notas explicativas</h1></div></header>
        <Card><Empty title="Não foi possível abrir a ferramenta">{list.error.message}</Empty></Card>
      </div>
    );
  }
  const { documents } = list.data;

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <p className="overline"><FileText size={14} aria-hidden="true" /> Setor público · NBC TSP, MCASP e CTSP 02</p>
          <h1>Notas explicativas</h1>
          <p>O contexto, os critérios e as informações qualitativas por trás dos números. Preencha a ficha da entidade, escolha
            os modelos e as notas se completam com os valores do exercício e do anterior. Se houver uma{" "}
            <Link to="/balancos">análise de balanços</Link> do mesmo cliente e exercício, os valores vêm dela.</p>
        </div>
        <Button variant="primary" icon={Plus} onClick={() => setCreating(true)}>Novas notas</Button>
      </header>

      <Card flush title="Suas notas" description="Cada documento é seu. A equipe e a administração não veem as notas.">
        {documents.length === 0 ? (
          <Empty title="Nenhuma nota ainda" action={<Button variant="primary" icon={Plus} onClick={() => setCreating(true)}>Novas notas</Button>}>
            Comece por um cliente da sua carteira e o exercício que vai fechar.
          </Empty>
        ) : (
          <div className="table-wrap">
            <table className="table responsive">
              <thead><tr><th>Cliente</th><th className="r">Notas</th><th>Valores</th><th>Atualizado</th><th className="r">Ações</th></tr></thead>
              <tbody>
                {documents.map((doc) => {
                  const [label, tone] = SOURCE[doc.amounts_source] ?? ["Sem valores", "neutral"];
                  return (
                    <tr key={doc.id} className="clickable" onClick={() => navigate(`/notas/${doc.id}`)}>
                      <td className="primary-cell">
                        <strong>{doc.client}</strong>
                        <span>Exercício {doc.year}{doc.cnpj ? ` · ${formatCnpj(doc.cnpj)}` : ""}</span>
                      </td>
                      <td data-label="Notas" className="r">{doc.count}</td>
                      <td data-label="Valores"><Badge tone={tone}>{label}</Badge></td>
                      <td data-label="Atualizado" className="subtle">{timeAgo(doc.updated_at)}</td>
                      <td data-label="Ações" className="r" onClick={(event) => event.stopPropagation()}>
                        <IconButton label="Excluir notas" icon={Trash2} onClick={() => setRemoving(doc)} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <TemplatesCard />

      {creating && <CreateDialog onClose={() => setCreating(false)} onDone={(doc) => navigate(`/notas/${doc.id}`)} />}
      {removing && <DeleteDialog doc={removing} onClose={() => setRemoving(null)} onDone={() => { setRemoving(null); list.reload(); toast("Notas excluídas."); }} />}
    </div>
  );
}

function CreateDialog({ onClose, onDone }) {
  const profile = useProfile();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const current = new Date().getFullYear();
  const years = Array.from({ length: 7 }, (_, index) => current - index);
  const clients = useMemo(() => (profile.municipalities ?? []).flatMap((city) => [
    ...(city.municipal_scope ? [{ value: city.code, label: `${city.name} (município)` }] : []),
    ...city.entities.map((entity) => ({ value: `${city.code}|${entity.cnpj}`, label: `${entity.name} · ${city.name}` })),
  ]), [profile.municipalities]);

  const submit = async (event) => {
    event.preventDefault();
    const form = Object.fromEntries(new FormData(event.currentTarget));
    const [ibge, cnpj] = String(form.client).split("|");
    setBusy(true);
    setError("");
    try {
      onDone(await api(NOTES, { method: "POST", body: { ibge, cnpj: cnpj || null, year: Number(form.year) } }));
    } catch (failure) {
      setError(failure.message);
      setBusy(false);
    }
  };

  return (
    <Dialog title="Novas notas explicativas" onClose={onClose}
      footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" type="submit" form="notes-form" loading={busy} disabled={!clients.length}>Abrir</Button></>}>
      {clients.length === 0 ? (
        <Empty title="Sua carteira está vazia" action={<Link className="btn primary" to="/carteira">Abrir minha carteira</Link>}>
          Adicione o município ou a entidade à sua carteira para montar as notas.
        </Empty>
      ) : (
        <form id="notes-form" className="stack" onSubmit={submit}>
          <Field label="Cliente">
            <select name="client" className="select" required defaultValue={clients[0].value}>
              {clients.map((client) => <option key={client.value} value={client.value}>{client.label}</option>)}
            </select>
          </Field>
          <Field label="Exercício">
            <select name="year" className="select" defaultValue={current - 1}>
              {years.map((year) => <option key={year} value={year}>{year}</option>)}
            </select>
          </Field>
          <p className="subtle">Se já existem notas deste cliente e exercício, elas abrem. A ficha da entidade vem do exercício anterior e os valores, da análise de balanços, quando houver.</p>
          {error && <Callout tone="danger">{error}</Callout>}
        </form>
      )}
    </Dialog>
  );
}

function DeleteDialog({ doc, onClose, onDone }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const remove = async () => {
    setBusy(true);
    try {
      await api(`${NOTES}/${doc.id}`, { method: "DELETE" });
      onDone();
    } catch (failure) {
      toast(failure.message, "error");
      setBusy(false);
    }
  };
  return (
    <Dialog title="Excluir notas" onClose={onClose}
      footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="danger" icon={Trash2} loading={busy} onClick={remove}>Excluir</Button></>}>
      <p>As notas de <strong>{doc.client}</strong> (exercício {doc.year}) serão apagadas com a ficha, os valores e o histórico de versões. Não dá para desfazer. A análise de balanços do cliente não muda.</p>
    </Dialog>
  );
}

// ---------- Detalhe ----------

function Detail({ id }) {
  const toast = useToast();
  const { navigate } = useRouter();
  const [doc, setDoc] = useState(null);
  const [error, setError] = useState(null);
  const [chosenTab, setTab] = useState(null);
  const [dialog, setDialog] = useState(null);

  useEffect(() => {
    api(`${NOTES}/${id}`).then(setDoc, setError);
  }, [id]);

  if (error) {
    return (
      <div className="page">
        <header className="page-head"><div><BackLink /><h1>Notas explicativas</h1></div></header>
        <Card><Empty title="Notas indisponíveis">{error.message}</Empty></Card>
      </div>
    );
  }
  if (!doc) return <div className="page"><LoadingCard lines={6} /></div>;

  const { analysis, previous } = doc.support;
  const profileCount = Object.keys(doc.profile).length;
  const hasValues = Object.values(doc.values.valores).some((section) => Object.values(section).some((value) => value !== null));
  const tab = chosenTab ?? (doc.notes.length ? "notas" : "inicio");
  const tabs = [
    ...(doc.notes.length ? [] : [["inicio", "Começar"]]),
    ["notas", `Notas${doc.notes.length ? ` (${doc.notes.length})` : ""}`],
    ["time", "Modelo do time"],
    ["ficha", `Ficha da entidade${profileCount ? ` (${profileCount})` : ""}`],
    ["valores", "Valores"],
    ["conferencia", "Conferência"],
  ];
  const replaced = (next) => { setDoc(next); setTab("notas"); };
  const stale = analysis && doc.amounts_source === "analise" && doc.amounts_imported_at && analysis.updated_at > doc.amounts_imported_at;

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <BackLink />
          <h1>{doc.client}</h1>
          <p className="row" style={{ gap: 8 }}>
            <span>Notas explicativas · exercício {doc.year}</span>
            {doc.cnpj && <span className="subtle">{formatCnpj(doc.cnpj)}</span>}
          </p>
        </div>
        {analysis && <Link className="btn" to={`/balancos/${analysis.id}`}><FileSpreadsheet size={16} aria-hidden="true" /> Análise de balanços</Link>}
      </header>

      {stale && (
        <Callout tone="warning">
          A análise de balanços mudou depois que os valores vieram para cá ({formatDateTime(analysis.updated_at)}).{" "}
          <Button size="sm" variant="ghost" icon={RefreshCw} onClick={() => setTab("valores")}>Ver valores</Button>
        </Callout>
      )}

      <div className="segmented" role="group" aria-label="Partes das notas">
        {tabs.map(([key, text]) => <button key={key} type="button" aria-pressed={tab === key} onClick={() => setTab(key)}>{text}</button>)}
      </div>

      {tab === "inicio" && <Start doc={doc} hasValues={hasValues} onTab={setTab} onModels={() => setDialog({ type: "modelos" })} onStart={(origin) => setDialog({ type: "partir", origin })} />}
      {tab === "notas" && <NotesEditor key={doc.notes_revision} doc={doc}
        onSaved={(revision, notes) => setDoc({ ...doc, notes, notes_revision: revision, updated_at: new Date().toISOString() })}
        onReplaced={replaced} onStart={(origin) => setDialog({ type: "partir", origin })} />}
      {tab === "time" && <TeamFill doc={doc} onDoc={setDoc} />}
      {tab === "ficha" && <Profile doc={doc} onSaved={setDoc} />}
      {tab === "valores" && <Amounts doc={doc} stale={stale} onSaved={setDoc} />}
      {tab === "conferencia" && <Review doc={doc} onDone={replaced} onTab={setTab} />}

      {dialog?.type === "modelos" && <ModelsDialog doc={doc} fixedMode="substituir" onClose={() => setDialog(null)} onDone={replaced} />}
      {dialog?.type === "partir" && <StartDialog doc={doc} origin={dialog.origin} onClose={() => setDialog(null)} onDone={replaced} />}
    </div>
  );
}

function BackLink() {
  return <Link to="/notas" className="btn ghost sm" style={{ marginLeft: -12, marginBottom: 8 }}><ArrowLeft size={16} aria-hidden="true" /> Notas explicativas</Link>;
}

// Primeira visita: de onde partir e o que preparar antes.
function Start({ doc, hasValues, onTab, onModels, onStart }) {
  const { analysis, previous } = doc.support;
  const profileCount = Object.keys(doc.profile).length;
  return (
    <div className="grid grid-main">
      <Card title="Como começar" description="Escolha de onde vêm as notas. Dá para trocar depois: a versão anterior fica no histórico.">
        <div className="notes-start">
          <button type="button" className="notes-option" onClick={onModels}>
            <LayoutTemplate size={20} aria-hidden="true" />
            <span><strong>Modelos do setor público</strong><span className="subtle">Contexto, base de preparação, itens patrimoniais com a política contábil, orçamento, fluxos e demais divulgações. Os sugeridos seguem os valores e a ficha.</span></span>
          </button>
          <button type="button" className="notes-option" onClick={() => onTab("time")}>
            <FileText size={20} aria-hidden="true" />
            <span><strong>Modelo do time</strong><span className="subtle">O Word padrão do grupo, com os campos grifados preenchidos a partir do Balanço Financeiro em PDF, da ficha e dos dados informados.</span></span>
          </button>
          {previous?.notes > 0 && (
            <button type="button" className="notes-option" onClick={() => onStart("anterior")}>
              <CalendarClock size={20} aria-hidden="true" />
              <span><strong>Notas de {previous.year}</strong><span className="subtle">As {previous.notes} notas do exercício anterior deste cliente, com os campos já apontando para {doc.year}.</span></span>
            </button>
          )}
          {analysis?.ai_notes > 0 && (
            <button type="button" className="notes-option" onClick={() => onStart("ia")}>
              <FileSpreadsheet size={20} aria-hidden="true" />
              <span><strong>Rascunho da IA</strong><span className="subtle">As {analysis.ai_notes} notas que a IA redigiu na análise de balanços. Revise os números antes de publicar.</span></span>
            </button>
          )}
        </div>
      </Card>
      <Card title="Antes de escrever" description="O que alimenta os campos das notas.">
        <ul className="notes-ready">
          <li>
            {profileCount ? <CircleCheck size={16} className="ok" aria-hidden="true" /> : <CircleAlert size={16} className="warn" aria-hidden="true" />}
            <span><strong>Ficha da entidade</strong> {profileCount ? `${profileCount} informações preenchidas` : "lei de criação, finalidade, critérios contábeis, contingências…"}</span>
            <Button size="sm" variant="ghost" onClick={() => onTab("ficha")}>Abrir</Button>
          </li>
          <li>
            {hasValues ? <CircleCheck size={16} className="ok" aria-hidden="true" /> : <CircleAlert size={16} className="warn" aria-hidden="true" />}
            <span><strong>Valores</strong> {hasValues ? (doc.amounts_source === "analise" ? "vieram da análise de balanços" : "digitados aqui") : analysis ? "há uma análise de balanços para importar" : "digite os valores ou faça a análise de balanços"}</span>
            <Button size="sm" variant="ghost" onClick={() => onTab("valores")}>Abrir</Button>
          </li>
        </ul>
      </Card>
    </div>
  );
}

// ---------- Ficha da entidade ----------

function Profile({ doc, onSaved }) {
  const toast = useToast();
  const initial = useMemo(() => Object.fromEntries(doc.support.profile_fields.map(({ key }) => [key, doc.profile[key] ?? ""])), [doc]);
  const [form, setForm] = useState(initial);
  const [busy, setBusy] = useState(false);
  const dirty = JSON.stringify(form) !== JSON.stringify(initial);
  const defaults = doc.support.profile_defaults ?? {};
  useEffect(() => setForm(initial), [initial]);

  const save = async () => {
    setBusy(true);
    try {
      const profile = Object.fromEntries(Object.entries(form).filter(([, value]) => value.trim()));
      await api(`${NOTES}/${doc.id}/ficha`, { method: "PUT", body: { profile } });
      onSaved(await api(`${NOTES}/${doc.id}`));
      toast("Ficha salva. Os campos {{info.…}} das notas já usam o novo texto.");
    } catch (failure) {
      toast(failure.message, "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="balance-toolbar">
        <p className="subtle">O que não está nos demonstrativos e só você sabe. Cada informação vira um campo, como {"{{info.lei_criacao}}"}, usado pelos modelos. Na abertura do exercício seguinte, a ficha é copiada.</p>
        <Button variant="primary" icon={Save} loading={busy} disabled={!dirty} onClick={save}>Salvar ficha</Button>
      </div>
      <Card>
        <div className="notes-profile">
          {doc.support.profile_fields.map(({ key, label, hint, long }) => (
            <Field key={key} label={label} hint={hint} className={long ? "wide" : ""}>
              {long ? (
                <textarea className="textarea" rows={long === "lista" ? 4 : 3} maxLength={4000} value={form[key]} onChange={(event) => setForm({ ...form, [key]: event.target.value })} />
              ) : (
                <input className="input" maxLength={4000} value={form[key]} placeholder={defaults[key] ? `${defaults[key]} (do cadastro)` : undefined} onChange={(event) => setForm({ ...form, [key]: event.target.value })} />
              )}
            </Field>
          ))}
        </div>
      </Card>
    </>
  );
}

// ---------- Valores ----------

function Amounts({ doc, stale, onSaved }) {
  const toast = useToast();
  const [importing, setImporting] = useState(false);
  const { analysis, previous } = doc.support;

  const importValues = async () => {
    setImporting(true);
    try {
      onSaved(await api(`${NOTES}/${doc.id}/valores/importar`, { method: "POST" }));
      toast("Valores atualizados a partir da análise de balanços.");
    } catch (failure) {
      toast(failure.message, "error");
    } finally {
      setImporting(false);
    }
  };
  const save = async (values, before) => {
    onSaved(await api(`${NOTES}/${doc.id}/valores`, { method: "PUT", body: { values, previous: before } }));
    toast("Valores salvos. Campos e quadros das notas recalculados.");
  };

  return (
    <>
      {analysis ? (
        <Callout tone={stale ? "warning" : "info"}>
          {doc.amounts_source === "analise"
            ? `Valores importados da análise de balanços em ${formatDateTime(doc.amounts_imported_at)}.${stale ? " A análise mudou depois disso." : ""}`
            : "Há uma análise de balanços deste cliente e exercício. Os valores abaixo foram digitados aqui e não mudam a análise."}{" "}
          <Button size="sm" icon={RefreshCw} loading={importing} onClick={importValues}>{doc.amounts_source === "analise" ? "Atualizar da análise" : "Importar da análise"}</Button>
        </Callout>
      ) : (
        <Callout tone="info">Sem análise de balanços concluída deste cliente e exercício: digite aqui os valores que as notas usam. Para indicadores e conferências entre quadros, use a <Link to="/balancos">Análise de balanços</Link>.</Callout>
      )}
      <Values year={doc.year} catalog={doc.support.catalog} current={doc.values.valores} previous={doc.values.anteriores}
        prior={previous?.values ? previous : null} priorLabel={previous && `Trazer ${previous.year} das notas anteriores`} saveLabel="Salvar valores"
        intro="Valores em reais do exercício e do anterior. Ajustar aqui não muda a análise de balanços." onSave={save} />
    </>
  );
}

// ---------- Conferência ----------

function Review({ doc, onDone, onTab }) {
  const toast = useToast();
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(null);
  useEffect(() => {
    api(`${NOTES}/${doc.id}/previa`, { method: "POST", body: { notes: doc.notes } }).then(setResult, (failure) => toast(failure.message, "error"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doc.id, doc.updated_at, doc.notes_revision]);

  const add = async (model) => {
    setBusy(model);
    try {
      onDone(await api(`${NOTES}/${doc.id}/modelos`, { method: "POST", body: { models: [model], mode: "acrescentar", revision: doc.notes_revision } }));
      toast("Nota incluída no fim. Ajuste a ordem se precisar.");
    } catch (failure) {
      toast(failure.message, "error");
      setBusy(null);
    }
  };

  if (!result) return <LoadingCard lines={5} />;
  const counts = result.review.reduce((all, item) => ({ ...all, [item.status]: (all[item.status] ?? 0) + 1 }), {});
  const order = { pendente: 0, atencao: 1, ok: 2 };
  const items = [...result.review].sort((a, b) => order[a.status] - order[b.status]);
  return (
    <>
      <div className="metrics balance-metrics">
        <div className="metric"><span className="metric-label">Pendentes</span><span className="metric-value">{counts.pendente ?? 0}</span><span className="subtle" style={{ fontSize: 13 }}>resolver antes de publicar</span></div>
        <div className="metric"><span className="metric-label">Recomendados</span><span className="metric-value">{counts.atencao ?? 0}</span><span className="subtle" style={{ fontSize: 13 }}>avalie se é material</span></div>
        <div className="metric"><span className="metric-label">Em ordem</span><span className="metric-value">{counts.ok ?? 0}</span><span className="subtle" style={{ fontSize: 13 }}>itens conferidos</span></div>
      </div>
      <Card title="O que as notas cobrem" description="Conferência qualitativa pelas NBC TSP 11 e CTSP 02: contexto, conformidade, itens com saldo, comparativos e trechos a completar.">
        <ul className="plain-list">
          {items.map((item, index) => {
            const [label, tone, Icon] = REVIEW[item.status];
            return (
              <li key={index} className="list-item">
                <Icon size={18} className={`review-${item.status}`} aria-hidden="true" />
                <div className="grow">
                  <div className="row" style={{ gap: 8 }}><strong>{item.title}</strong><Badge tone={tone}>{label}</Badge></div>
                  <span className="meta" style={{ display: "block" }}>{item.detail}</span>
                </div>
                {item.model && item.status !== "ok" && <Button size="sm" icon={Plus} loading={busy === item.model} onClick={() => add(item.model)}>Incluir nota</Button>}
                {!item.model && item.status !== "ok" && <Button size="sm" variant="ghost" icon={ClipboardCheck} onClick={() => onTab(item.title.startsWith("Comparativo") ? "valores" : "notas")}>Abrir</Button>}
              </li>
            );
          })}
        </ul>
      </Card>
    </>
  );
}
