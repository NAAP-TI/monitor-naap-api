// Análise de balanços com IA: envio dos demonstrativos, indicadores, conferências e rascunho das notas explicativas.
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft, ArrowDown, ArrowUp, CircleAlert, CircleCheck, CircleHelp, CircleX, Copy, FileSpreadsheet, FileText,
  Paperclip, Pencil, Plus, RefreshCw, Save, Sparkles, ThumbsDown, ThumbsUp, Trash2, Upload,
} from "lucide-react";
import { api } from "../api.js";
import { useProfile } from "../App.jsx";
import { Link, useRouter } from "../router.jsx";
import {
  Badge, Button, Callout, Card, Dialog, Empty, Field, IconButton, LoadingCard, formatCnpj, money, number,
  timeAgo, useLoad, useToast,
} from "../components/ui.jsx";

const BASE = "/api/balancos";
const STATUS = {
  rascunho: ["Aguardando arquivos", "neutral"],
  na_fila: ["Na fila", "info"],
  processando: ["Analisando", "info"],
  concluida: ["Concluída", "success"],
  falhou: ["Não concluída", "danger"],
};
const STATEMENTS = [
  ["completo", "Vários demonstrativos"],
  ["bo", "Balanço Orçamentário"],
  ["bf", "Balanço Financeiro"],
  ["bp", "Balanço Patrimonial"],
  ["dvp", "Variações Patrimoniais (DVP)"],
  ["dfc", "Fluxos de Caixa (DFC)"],
  ["outro", "Outro documento"],
];
const STATEMENT_LABEL = Object.fromEntries(STATEMENTS);
const STEPS = [["lendo", "Lendo os demonstrativos"], ["conferindo", "Calculando indicadores e conferências"], ["redigindo", "Redigindo as notas explicativas"]];
const CHECK = {
  ok: ["Confere", "success", CircleCheck],
  divergente: ["Divergente", "danger", CircleX],
  atencao: ["Atenção", "warning", CircleAlert],
  nao_verificado: ["Não verificado", "neutral", CircleHelp],
};
const LEVEL = { bom: ["Adequado", "success"], atencao: ["Atenção", "warning"], critico: ["Crítico", "danger"], neutro: ["Informativo", "neutral"] };
const SEVERITY = { alta: ["Alta", "danger"], media: ["Média", "warning"], baixa: ["Baixa", "neutral"] };
const ACCEPT = ".pdf,.xlsx,.xlsm,.csv,application/pdf,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv";
const MAX_FILE = 20 * 1024 * 1024;
const decimal = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const percent = new Intl.NumberFormat("pt-BR", { style: "percent", minimumFractionDigits: 1, maximumFractionDigits: 1 });

function formatValue(value, kind) {
  if (value === null || value === undefined) return "—";
  if (kind === "pct") return percent.format(value);
  if (kind === "ratio") return decimal.format(value);
  return money.format(value);
}

function size(bytes) {
  if (bytes < 1024 * 1024) return `${number.format(Math.max(1, Math.round(bytes / 1024)))} KB`;
  return `${new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 }).format(bytes / 1024 / 1024)} MB`;
}

// Aceita "1.234.567,89", "1234567.89" e "-R$ 10,00". Vazio vira null.
export function parseAmount(text) {
  const clean = String(text ?? "").replace(/R\$|\s/g, "");
  if (!clean) return null;
  const normalized = clean.includes(",") ? clean.replace(/\./g, "").replace(",", ".") : clean;
  const value = Number(normalized.replace(/^\((.*)\)$/, "-$1"));
  return Number.isFinite(value) ? value : NaN;
}

export default function Balances() {
  const { path } = useRouter();
  const id = path.split("/")[2];
  return id ? <Detail key={id} id={id} /> : <List />;
}

function PageHead({ children, back }) {
  return (
    <header className="page-head">
      <div>
        {back && <Link to="/balancos" className="btn ghost sm" style={{ marginLeft: -12, marginBottom: 8 }}><ArrowLeft size={16} aria-hidden="true" /> Análises</Link>}
        {children}
      </div>
    </header>
  );
}

function Privacy() {
  return (
    <Callout tone="info">
      Os arquivos vão para a API da Claude (Anthropic) só para esta análise, pelo servidor do NAAP Monitor, e não são usados
      para treinar modelos. Indicadores e conferências são calculados pelo sistema a partir dos valores lidos. As notas são
      um rascunho: revise e complete antes de publicar.
    </Callout>
  );
}

function List() {
  const toast = useToast();
  const { navigate } = useRouter();
  const list = useLoad(() => api(BASE));
  const [creating, setCreating] = useState(false);
  const [removing, setRemoving] = useState(null);

  if (list.loading && !list.data) return <div className="page"><LoadingCard lines={6} /></div>;
  if (list.error) {
    return (
      <div className="page">
        <PageHead back={false}><h1>Análise de balanços</h1></PageHead>
        <Card><Empty title="Não foi possível abrir a ferramenta">{list.error.message}</Empty></Card>
      </div>
    );
  }
  const { analyses, configured } = list.data;

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <p className="overline"><Sparkles size={14} aria-hidden="true" /> Inteligência artificial · versão para validação</p>
          <h1>Análise de balanços</h1>
          <p>Envie o BO, BF, BP, DVP e DFC de um cliente. A IA lê os demonstrativos, o sistema calcula indicadores e confere os
            quadros entre si, e você recebe um rascunho das notas explicativas para revisar.</p>
        </div>
        <Button variant="primary" icon={Plus} onClick={() => setCreating(true)}>Nova análise</Button>
      </header>

      {!configured && <Callout tone="warning">A IA ainda não foi configurada no servidor. Você pode preparar as análises e enviar os arquivos; a análise fica disponível quando a administração instalar a chave.</Callout>}
      <Privacy />

      <Card flush title="Suas análises" description="Cada análise é sua. A equipe e a administração não veem os arquivos nem as notas.">
        {analyses.length === 0 ? (
          <Empty title="Nenhuma análise ainda" action={<Button variant="primary" icon={Plus} onClick={() => setCreating(true)}>Nova análise</Button>}>
            Comece por um cliente da sua carteira e o exercício que vai fechar.
          </Empty>
        ) : (
          <div className="table-wrap">
            <table className="table responsive">
              <thead><tr><th>Cliente</th><th>Situação</th><th className="r">Arquivos</th><th>Atualizada</th><th className="r">Ações</th></tr></thead>
              <tbody>
                {analyses.map((item) => {
                  const [label, tone] = STATUS[item.status];
                  return (
                    <tr key={item.id} className="clickable" onClick={() => navigate(`/balancos/${item.id}`)}>
                      <td className="primary-cell">
                        <strong>{item.client}</strong>
                        <span>Exercício {item.year}{item.cnpj ? ` · ${formatCnpj(item.cnpj)}` : ""}</span>
                      </td>
                      <td data-label="Situação"><Badge tone={tone}>{label}</Badge></td>
                      <td data-label="Arquivos" className="r">{item.files.length}</td>
                      <td data-label="Atualizada" className="subtle">{timeAgo(item.updated_at)}</td>
                      <td data-label="Ações" className="r" onClick={(event) => event.stopPropagation()}>
                        <IconButton label="Excluir análise" icon={Trash2} disabled={item.status === "processando"} onClick={() => setRemoving(item)} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {creating && <CreateDialog onClose={() => setCreating(false)} onDone={(item) => navigate(`/balancos/${item.id}`)} />}
      {removing && <DeleteDialog item={removing} onClose={() => setRemoving(null)} onDone={() => { setRemoving(null); list.reload(); toast("Análise excluída com os arquivos."); }} />}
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
      onDone(await api(BASE, { method: "POST", body: { ibge, cnpj: cnpj || null, year: Number(form.year), context: form.context } }));
    } catch (failure) {
      setError(failure.message);
      setBusy(false);
    }
  };

  return (
    <Dialog title="Nova análise de balanço" onClose={onClose}
      footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" type="submit" form="balance-form" loading={busy} disabled={!clients.length}>Criar e enviar arquivos</Button></>}>
      {clients.length === 0 ? (
        <Empty title="Sua carteira está vazia" action={<Link className="btn primary" to="/carteira">Abrir minha carteira</Link>}>
          Adicione o município ou a entidade à sua carteira para analisar os balanços.
        </Empty>
      ) : (
        <form id="balance-form" className="stack" onSubmit={submit}>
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
          <Field label="Informações para as notas (opcional)" hint="O que não está nos demonstrativos: lei de criação, critérios de depreciação, fatos relevantes, eventos depois do encerramento, explicação de diferenças conhecidas.">
            <textarea name="context" className="textarea" maxLength={4000} rows={5} />
          </Field>
          {error && <Callout tone="danger">{error}</Callout>}
        </form>
      )}
    </Dialog>
  );
}

function DeleteDialog({ item, onClose, onDone }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const remove = async () => {
    setBusy(true);
    try {
      await api(`${BASE}/${item.id}`, { method: "DELETE" });
      onDone();
    } catch (failure) {
      toast(failure.message, "error");
      setBusy(false);
    }
  };
  return (
    <Dialog title="Excluir análise" onClose={onClose}
      footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="danger" icon={Trash2} loading={busy} onClick={remove}>Excluir</Button></>}>
      <p>A análise de <strong>{item.client}</strong> (exercício {item.year}) será apagada com os arquivos, os valores lidos e as notas. Não dá para desfazer.</p>
    </Dialog>
  );
}

// ---------- Detalhe ----------

function Detail({ id }) {
  const toast = useToast();
  const { navigate } = useRouter();
  const meta = useLoad(() => api(BASE));
  const [item, setItem] = useState(null);
  const [error, setError] = useState(null);
  const [tab, setTab] = useState("resumo");
  const [removing, setRemoving] = useState(false);

  const load = async () => {
    try {
      setItem(await api(`${BASE}/${id}`));
      setError(null);
    } catch (failure) {
      setError(failure);
    }
  };
  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [id]);
  const running = item && ["na_fila", "processando"].includes(item.status);
  useEffect(() => {
    if (!running) return undefined;
    const timer = setInterval(load, 4000);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running]);

  if (error) return <div className="page"><PageHead back><h1>Análise de balanços</h1></PageHead><Card><Empty title="Análise indisponível">{error.message}</Empty></Card></div>;
  if (!item || !meta.data) return <div className="page"><LoadingCard lines={6} /></div>;

  const [label, tone] = STATUS[item.status];
  const done = item.status === "concluida";
  const counts = done ? {
    divergent: item.checks.filter((check) => check.status === "divergente").length,
    warning: item.checks.filter((check) => check.status === "atencao").length,
    findings: item.findings.length,
    pending: item.pending.length,
  } : null;
  const tabs = done ? [
    ["resumo", "Resumo"],
    ["conferencias", `Conferências${counts.divergent + counts.findings ? ` (${counts.divergent + counts.findings})` : ""}`],
    ["indicadores", "Indicadores"],
    ["notas", "Notas explicativas"],
    ["valores", "Valores lidos"],
    ["arquivos", "Arquivos"],
  ] : [];

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <Link to="/balancos" className="btn ghost sm" style={{ marginLeft: -12, marginBottom: 8 }}><ArrowLeft size={16} aria-hidden="true" /> Análises</Link>
          <h1>{item.client}</h1>
          <p className="row" style={{ gap: 8 }}>
            <span>Exercício {item.year}</span><Badge tone={tone}>{label}</Badge>
            {done && <span className="subtle">concluída {timeAgo(item.finished_at)}</span>}
          </p>
        </div>
        <Button variant="ghost" icon={Trash2} disabled={item.status === "processando"} onClick={() => setRemoving(true)}>Excluir</Button>
      </header>

      {running && <Progress item={item} />}
      {item.status === "falhou" && <Callout tone="danger">{item.error}</Callout>}
      {!done && !running && <Prepare item={item} configured={meta.data.configured} onChange={load} />}

      {done && (
        <>
          <div className="segmented" role="group" aria-label="Partes da análise">
            {tabs.map(([key, text]) => <button key={key} type="button" aria-pressed={tab === key} onClick={() => setTab(key)}>{text}</button>)}
          </div>
          {tab === "resumo" && <Summary item={item} counts={counts} onOpen={setTab} />}
          {tab === "conferencias" && <Checks item={item} />}
          {tab === "indicadores" && <Indicators item={item} />}
          {tab === "notas" && <NotesEditor item={item} onSaved={(revision, notes) => setItem({ ...item, notes, notes_revision: revision })} />}
          {tab === "valores" && <Values item={item} catalog={meta.data.fields} onSaved={(result) => { setItem({ ...item, ...result }); toast("Valores salvos. Indicadores e conferências recalculados."); }} />}
          {tab === "arquivos" && <Prepare item={item} configured={meta.data.configured} onChange={load} rerun />}
        </>
      )}

      {removing && <DeleteDialog item={item} onClose={() => setRemoving(false)} onDone={() => { toast("Análise excluída com os arquivos."); navigate("/balancos"); }} />}
    </div>
  );
}

function Progress({ item }) {
  const index = STEPS.findIndex(([key]) => key === item.stage);
  return (
    <Card title={item.status === "na_fila" ? "Na fila para análise" : "Analisando os demonstrativos"}
      description="Leva alguns minutos, conforme o tamanho dos arquivos. Pode sair desta tela: a análise continua no servidor.">
      <ol className="balance-steps">
        {STEPS.map(([key, text], position) => {
          const state = item.status === "na_fila" ? "todo" : position < index ? "done" : position === index ? "doing" : "todo";
          return (
            <li key={key} data-state={state}>
              {state === "done" ? <CircleCheck size={18} aria-hidden="true" /> : state === "doing" ? <span className="spinner" aria-hidden="true" /> : <span className="dot" aria-hidden="true" />}
              <span>{text}</span>
            </li>
          );
        })}
      </ol>
    </Card>
  );
}

function Prepare({ item, configured, onChange, rerun }) {
  const toast = useToast();
  const input = useRef(null);
  const [statement, setStatement] = useState("completo");
  const [uploading, setUploading] = useState([]);
  const [context, setContext] = useState(item.context ?? "");
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);

  const send = async (files) => {
    const list = [...files];
    if (input.current) input.current.value = "";
    for (const file of list) {
      if (file.size > MAX_FILE) {
        toast(`${file.name} passa de 20 MB. Envie só as páginas dos demonstrativos.`, "error");
        continue;
      }
      setUploading((current) => [...current, file.name]);
      try {
        await api(`${BASE}/${item.id}/arquivos?nome=${encodeURIComponent(file.name)}&tipo=${statement}`, { method: "POST", file });
      } catch (failure) {
        toast(`${file.name}: ${failure.message}`, "error");
      } finally {
        setUploading((current) => current.filter((name) => name !== file.name));
      }
    }
    onChange();
  };

  const remove = async (file) => {
    try {
      await api(`${BASE}/${item.id}/arquivos/${file.id}`, { method: "DELETE" });
      onChange();
    } catch (failure) {
      toast(failure.message, "error");
    }
  };

  const analyse = async () => {
    setBusy(true);
    try {
      if (context !== (item.context ?? "")) await api(`${BASE}/${item.id}/contexto`, { method: "PUT", body: { context } });
      await api(`${BASE}/${item.id}/analisar`, { method: "POST" });
      setConfirm(false);
      onChange();
    } catch (failure) {
      toast(failure.message, "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid grid-main">
      <Card title="Demonstrativos" description="PDF (inclusive digitalizado), XLSX ou CSV. Até 8 arquivos e 24 MB por análise.">
        <div className="stack">
          <div className="balance-drop" onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); send(event.dataTransfer.files); }}>
            <Upload size={22} aria-hidden="true" />
            <div className="grow">
              <strong>Arraste os arquivos ou escolha no computador</strong>
              <span className="subtle">O PDF completo das demonstrações serve. Se forem arquivos separados, indique o demonstrativo de cada um.</span>
            </div>
            <div className="row">
              <select className="select" value={statement} onChange={(event) => setStatement(event.target.value)} aria-label="Demonstrativo dos próximos arquivos">
                {STATEMENTS.map(([key, text]) => <option key={key} value={key}>{text}</option>)}
              </select>
              <Button icon={Paperclip} onClick={() => input.current?.click()}>Escolher</Button>
            </div>
            <input ref={input} type="file" multiple accept={ACCEPT} hidden onChange={(event) => send(event.target.files)} />
          </div>
          {item.files.length === 0 && uploading.length === 0 ? <p className="subtle">Nenhum arquivo enviado.</p> : (
            <ul className="plain-list balance-files">
              {item.files.map((file) => (
                <li key={file.id} className="list-item">
                  {file.type === "pdf" ? <FileText size={20} aria-hidden="true" /> : <FileSpreadsheet size={20} aria-hidden="true" />}
                  <div className="grow">
                    <strong>{file.name}</strong>
                    <span className="meta">{STATEMENT_LABEL[file.statement]} · {size(file.size)}</span>
                  </div>
                  <IconButton label={`Remover ${file.name}`} icon={Trash2} onClick={() => remove(file)} />
                </li>
              ))}
              {uploading.map((name) => (
                <li key={name} className="list-item"><span className="spinner" aria-hidden="true" /><div className="grow"><strong>{name}</strong><span className="meta">Enviando…</span></div></li>
              ))}
            </ul>
          )}
        </div>
      </Card>
      <Card title="Informações do contador" description="Entram na redação das notas. Nada aqui é inventado pela IA.">
        <div className="stack">
          <Field label="Contexto para as notas (opcional)" hint="Lei de criação, critérios de depreciação e reavaliação, RPPS, fatos relevantes, eventos subsequentes, causas de diferenças conhecidas.">
            <textarea className="textarea" rows={8} maxLength={4000} value={context} onChange={(event) => setContext(event.target.value)} />
          </Field>
          {!configured && <Callout tone="warning">A IA ainda não foi configurada no servidor. Avise a administração.</Callout>}
          <Button variant="primary" icon={rerun ? RefreshCw : Sparkles} disabled={!configured || item.files.length === 0 || uploading.length > 0}
            loading={busy} onClick={() => (rerun ? setConfirm(true) : analyse())}>
            {rerun ? "Analisar de novo" : "Analisar com IA"}
          </Button>
          <Privacy />
        </div>
      </Card>
      {confirm && (
        <Dialog title="Analisar de novo" onClose={() => setConfirm(false)}
          footer={<><Button onClick={() => setConfirm(false)}>Cancelar</Button><Button variant="primary" icon={RefreshCw} loading={busy} onClick={analyse}>Analisar de novo</Button></>}>
          <p>Uma nova análise substitui os valores lidos, as conferências e as notas atuais, inclusive o que você editou. Copie as notas antes, se quiser guardar.</p>
        </Dialog>
      )}
    </div>
  );
}

function Summary({ item, counts, onOpen }) {
  const extraction = item.extraction ?? {};
  return (
    <>
      <div className="metrics balance-metrics">
        <button type="button" className="metric" onClick={() => onOpen("conferencias")}>
          <span className="metric-label">Conferências divergentes</span>
          <span className="metric-value">{counts.divergent}</span>
          <span className="subtle" style={{ fontSize: 13 }}>{counts.warning} pedem atenção</span>
        </button>
        <button type="button" className="metric" onClick={() => onOpen("conferencias")}>
          <span className="metric-label">Achados da leitura</span>
          <span className="metric-value">{counts.findings}</span>
          <span className="subtle" style={{ fontSize: 13 }}>apontados pela IA</span>
        </button>
        <button type="button" className="metric" onClick={() => onOpen("notas")}>
          <span className="metric-label">Notas redigidas</span>
          <span className="metric-value">{item.notes.length}</span>
          <span className="subtle" style={{ fontSize: 13 }}>{counts.pending} pendências para completar</span>
        </button>
      </div>
      <div className="grid grid-main">
        <Card title="Leitura geral" description="Rascunho para você; não vai para a publicação.">
          <p className="balance-text">{item.summary || "—"}</p>
          {extraction.observacoes && <Callout tone="warning">{extraction.observacoes}</Callout>}
          {extraction.editado && <p className="subtle">Você corrigiu valores lidos depois da análise. Indicadores e conferências já usam os valores corrigidos; as notas não foram reescritas.</p>}
        </Card>
        <Card title="Pendências para as notas" description="O que só você pode completar ou resolver antes de publicar.">
          {item.pending.length === 0 ? <p className="subtle">Nenhuma pendência apontada.</p> : (
            <ul className="balance-pending">
              {item.pending.map((entry, index) => <li key={index}><strong>{entry.note}</strong> {entry.description}</li>)}
            </ul>
          )}
        </Card>
      </div>
      <Feedback item={item} />
    </>
  );
}

function Checks({ item }) {
  const order = { divergente: 0, atencao: 1, ok: 2, nao_verificado: 3 };
  const checks = [...item.checks].sort((a, b) => order[a.status] - order[b.status]);
  return (
    <>
      <Card flush title="Conferências entre demonstrativos" description="Calculadas pelo sistema. Diferença aceita: R$ 1,00 ou 0,001% do valor, para arredondamentos.">
        <ul className="plain-list">
          {checks.map((check) => {
            const [text, tone, Icon] = CHECK[check.status];
            return (
              <li key={check.key} className={`balance-check ${check.status}`}>
                <Icon size={20} aria-hidden="true" />
                <div className="grow">
                  <div className="spread">
                    <strong>{check.title}</strong>
                    <Badge tone={tone}>{text}</Badge>
                  </div>
                  <span className="meta">{check.statements.join(" × ")}</span>
                  {check.status !== "nao_verificado" && (
                    <dl className="balance-compare">
                      <div><dt>{check.labels[0]}</dt><dd>{money.format(check.expected)}</dd></div>
                      <div><dt>{check.labels[1]}</dt><dd>{money.format(check.found)}</dd></div>
                      <div><dt>Diferença</dt><dd>{money.format(check.difference)}</dd></div>
                    </dl>
                  )}
                  {check.status !== "ok" && <p className="subtle">{check.explanation}</p>}
                </div>
              </li>
            );
          })}
        </ul>
      </Card>
      <Card flush title="Achados da leitura" description="Pontos que a IA viu nos documentos. Confira cada um na página indicada.">
        {item.findings.length === 0 ? <Empty title="Nenhum achado">A leitura não apontou problemas além das conferências.</Empty> : (
          <ul className="plain-list">
            {item.findings.map((finding, index) => {
              const [text, tone] = SEVERITY[finding.severity] ?? SEVERITY.media;
              return (
                <li key={index} className="balance-check">
                  <CircleAlert size={20} aria-hidden="true" />
                  <div className="grow">
                    <div className="spread"><strong>{finding.title}</strong><Badge tone={tone}>{text}</Badge></div>
                    <span className="meta">{finding.statement}</span>
                    <p>{finding.description}</p>
                    {finding.evidence && <p className="subtle"><strong>Evidência:</strong> {finding.evidence}</p>}
                    {finding.recommendation && <p className="subtle"><strong>O que fazer:</strong> {finding.recommendation}</p>}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </>
  );
}

function Indicators({ item }) {
  const groups = item.indicators.reduce((all, indicator) => {
    (all[indicator.group] ??= []).push(indicator);
    return all;
  }, {});
  if (item.indicators.length === 0) return <Card><Empty title="Sem indicadores">Os valores lidos não bastam para calcular indicadores. Corrija em Valores lidos.</Empty></Card>;
  return Object.entries(groups).map(([group, indicators]) => (
    <Card key={group} flush title={group}>
      <div className="table-wrap">
        <table className="table responsive">
          <thead><tr><th>Indicador</th><th className="r">Valor</th><th>Leitura</th></tr></thead>
          <tbody>
            {indicators.map((indicator) => {
              const [text, tone] = LEVEL[indicator.status] ?? LEVEL.neutro;
              return (
                <tr key={indicator.key}>
                  <td className="primary-cell"><strong>{indicator.name}</strong><span>{indicator.formula}</span></td>
                  <td data-label="Valor" className="r"><strong>{formatValue(indicator.value, indicator.kind)}</strong></td>
                  <td data-label="Leitura">
                    <Badge tone={tone}>{text}</Badge>
                    {indicator.reading && <div className="subtle balance-reading">{indicator.reading}</div>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Card>
  ));
}

function notesText(notes) {
  return notes.map((note, index) => `Nota ${index + 1} – ${note.title}\n\n${note.text.trim()}`).join("\n\n\n");
}

function NotesEditor({ item, onSaved }) {
  const toast = useToast();
  const [notes, setNotes] = useState(item.notes);
  const [busy, setBusy] = useState(false);
  const dirty = JSON.stringify(notes) !== JSON.stringify(item.notes);
  const missing = notes.reduce((total, note) => total + (note.text.match(/\[COMPLETAR/g)?.length ?? 0), 0);

  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (event) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const update = (index, change) => setNotes((current) => current.map((note, position) => (position === index ? { ...note, ...change } : note)));
  const move = (index, step) => setNotes((current) => {
    const next = [...current];
    [next[index], next[index + step]] = [next[index + step], next[index]];
    return next;
  });

  const save = async () => {
    setBusy(true);
    try {
      const { revision } = await api(`${BASE}/${item.id}/notas`, { method: "PUT", body: { notes, revision: item.notes_revision } });
      onSaved(revision, notes);
      toast("Notas salvas.");
    } catch (failure) {
      toast(failure.message, "error");
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(notesText(notes));
      toast("Notas copiadas. Cole no Word ou no sistema contábil.");
    } catch {
      toast("O navegador não deixou copiar. Selecione o texto manualmente.", "error");
    }
  };

  return (
    <>
      <div className="balance-toolbar">
        <p className="subtle">
          {missing ? `${missing} ${missing === 1 ? "trecho marcado" : "trechos marcados"} com [COMPLETAR] para você preencher. ` : ""}
          A numeração segue a ordem abaixo.
        </p>
        <div className="row">
          <Button icon={Copy} onClick={copy}>Copiar todas</Button>
          <Button variant="primary" icon={Save} loading={busy} disabled={!dirty} onClick={save}>Salvar notas</Button>
        </div>
      </div>
      {notes.map((note, index) => (
        <Card key={index} className="balance-note">
          <div className="balance-note-head">
            <span className="balance-note-number">Nota {index + 1}</span>
            <input className="input" value={note.title} maxLength={200} aria-label={`Título da nota ${index + 1}`} onChange={(event) => update(index, { title: event.target.value })} />
            <IconButton label="Subir nota" icon={ArrowUp} disabled={index === 0} onClick={() => move(index, -1)} />
            <IconButton label="Descer nota" icon={ArrowDown} disabled={index === notes.length - 1} onClick={() => move(index, 1)} />
            <IconButton label="Remover nota" icon={Trash2} onClick={() => setNotes((current) => current.filter((_, position) => position !== index))} />
          </div>
          <textarea className="textarea balance-note-text" value={note.text} maxLength={30000} aria-label={`Texto da nota ${index + 1}`}
            rows={Math.min(24, Math.max(6, Math.ceil(note.text.length / 90) + note.text.split("\n").length))}
            onChange={(event) => update(index, { text: event.target.value })} />
        </Card>
      ))}
      <Button icon={Plus} onClick={() => setNotes((current) => [...current, { title: "Nova nota", text: "" }])} disabled={notes.length >= 60}>Adicionar nota</Button>
    </>
  );
}

function Values({ item, catalog, onSaved }) {
  const toast = useToast();
  const initial = useMemo(() => Object.fromEntries(Object.entries(catalog).map(([section, { fields }]) => [section,
    Object.fromEntries(fields.map(({ key }) => {
      const value = item.extraction?.valores?.[section]?.[key];
      return [key, value === null || value === undefined ? "" : decimal.format(value)];
    }))])), [catalog, item.extraction]);
  const [form, setForm] = useState(initial);
  const [busy, setBusy] = useState(false);
  const sources = item.extraction?.fontes ?? {};
  const invalid = Object.values(form).some((fields) => Object.values(fields).some((text) => Number.isNaN(parseAmount(text))));
  const dirty = JSON.stringify(form) !== JSON.stringify(initial);

  const save = async () => {
    setBusy(true);
    try {
      const values = Object.fromEntries(Object.entries(form).map(([section, fields]) => [section,
        Object.fromEntries(Object.entries(fields).map(([key, text]) => [key, parseAmount(text)]))]));
      onSaved(await api(`${BASE}/${item.id}/valores`, { method: "PUT", body: { values } }));
    } catch (failure) {
      toast(failure.message, "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="balance-toolbar">
        <p className="subtle">Valores lidos pela IA, em reais. Corrija o que estiver errado e salve: indicadores e conferências são recalculados na hora. Campo vazio = não encontrado.</p>
        <Button variant="primary" icon={Save} loading={busy} disabled={!dirty || invalid} onClick={save}>Salvar e recalcular</Button>
      </div>
      <div className="grid grid-2">
        {Object.entries(catalog).map(([section, { title, fields }]) => (
          <Card key={section} title={title}>
            <div className="balance-values">
              {fields.map(({ key, label }) => {
                const text = form[section][key];
                const wrong = Number.isNaN(parseAmount(text));
                return (
                  <label key={key} className="balance-value">
                    <span>{label}{sources[`${section}.${key}`] && <small className="subtle"> · {sources[`${section}.${key}`]}</small>}</span>
                    <input className="input num" inputMode="decimal" value={text} aria-invalid={wrong || undefined}
                      onChange={(event) => setForm({ ...form, [section]: { ...form[section], [key]: event.target.value } })} />
                    {wrong && <small className="error">Use o formato 1.234.567,89</small>}
                  </label>
                );
              })}
            </div>
          </Card>
        ))}
      </div>
    </>
  );
}

function Feedback({ item }) {
  const toast = useToast();
  const [choice, setChoice] = useState(item.feedback);
  const [comment, setComment] = useState(item.feedback_comment ?? "");
  const [busy, setBusy] = useState(false);
  const options = [["util", "Útil como veio", ThumbsUp], ["ajustes", "Útil com ajustes", Pencil], ["nao_util", "Não ajudou", ThumbsDown]];

  const save = async () => {
    setBusy(true);
    try {
      await api(`${BASE}/${item.id}/avaliacao`, { method: "PUT", body: { feedback: choice, comment } });
      toast("Obrigado. A avaliação ajuda a ajustar a ferramenta.");
    } catch (failure) {
      toast(failure.message, "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title="Avalie esta análise" description="Estamos validando a ferramenta com os contadores. Diga se o resultado ajudou e o que faltou.">
      <div className="stack">
        <div className="segmented" role="group" aria-label="Avaliação">
          {options.map(([key, text, Icon]) => (
            <button key={key} type="button" aria-pressed={choice === key} onClick={() => setChoice(key)}>
              <Icon size={14} aria-hidden="true" /> {text}
            </button>
          ))}
        </div>
        <Field label="Comentário (opcional)">
          <textarea className="textarea" rows={3} maxLength={1000} value={comment} onChange={(event) => setComment(event.target.value)} />
        </Field>
        <Button icon={Save} loading={busy} disabled={!choice} onClick={save} style={{ justifySelf: "start" }}>Enviar avaliação</Button>
      </div>
    </Card>
  );
}
