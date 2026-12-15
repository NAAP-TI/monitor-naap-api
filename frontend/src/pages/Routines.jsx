// Rotinas e POPs (contador e líder): checklists de fechamento e conferência, POPs da equipe e base de dúvidas.
// O contador monta itens pessoais; o líder publica para o grupo, atribui execuções e propõe padrão à Gestão.
import { useEffect, useMemo, useState } from "react";
import {
  ArrowDown, ArrowUp, BookOpen, Check, CircleHelp, Copy, Pencil, Plus, Search, Send, Sparkles, Trash2, UserPlus, Users,
  ListChecks, Play, Archive, Undo2, Wand2,
} from "lucide-react";
import { api } from "../api.js";
import { useProfile } from "../App.jsx";
import {
  Badge, Button, Callout, Card, Dialog, Empty, Field, IconButton, LoadingCard, formatDate, timeAgo, useLoad, useToast,
} from "../components/ui.jsx";
import { FREQUENCY } from "../components/suggestions.jsx";

export const KIND = {
  checklist: { label: "Checklist", icon: ListChecks },
  pop: { label: "POP", icon: BookOpen },
  faq: { label: "Dúvida frequente", icon: CircleHelp },
};
export const CATEGORY = {
  fechamento_mensal: "Fechamento mensal", fechamento_anual: "Fechamento anual", conferencia: "Conferência",
  prestacao_contas: "Prestação de contas", licitacoes: "Licitações e contratos", pessoal: "Pessoal e folha", outro: "Geral",
};
export const SCOPE = { pessoal: ["Pessoal", "neutral"], grupo: ["Do grupo", "info"], padrao: ["Padrão NAAP", "success"] };
const CONFIDENCE = { alta: ["Confiança alta", "success"], media: ["Confiança média", "warning"], baixa: ["Confiança baixa", "danger"] };
const notify = () => window.dispatchEvent(new Event("naap-rotinas"));

export function ScopeBadge({ item }) {
  const [label, tone] = SCOPE[item.scope];
  return (
    <>
      <Badge tone={tone}>{label}</Badge>
      {item.proposal === "pendente" && <Badge tone="warning">Proposto como padrão</Badge>}
      {item.proposal === "recusada" && <Badge tone="neutral">Padrão não aprovado</Badge>}
    </>
  );
}

// Conteúdo de um item (usado também na Gestão).
export function RoutineContent({ item }) {
  return (
    <div className="stack">
      {item.summary && <p className="muted">{item.summary}</p>}
      {item.body && <div className="rt-body">{item.body}</div>}
      {item.items?.length > 0 && (
        <ol className="rt-steps">
          {item.items.map((step) => (
            <li key={step.id}><strong>{step.text}</strong>{step.hint && <small>{step.hint}</small>}</li>
          ))}
        </ol>
      )}
      {item.reference && <p className="subtle rt-ref"><BookOpen size={14} aria-hidden="true" /> {item.reference}</p>}
      <p className="subtle" style={{ fontSize: 13 }}>
        {item.author}{item.group ? ` · ${item.group}` : ""} · atualizado {timeAgo(item.updated_at)}
      </p>
    </div>
  );
}

// ---------- Editor ----------

const BLANK = { kind: "checklist", category: "fechamento_mensal", title: "", summary: "", body: "", reference: "", items: [], scope: "pessoal" };

function Editor({ initial, lead, onClose, onSaved }) {
  const toast = useToast();
  const [form, setForm] = useState(() => ({ ...BLANK, ...initial, items: (initial?.items ?? []).map((step) => ({ ...step })) }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const set = (key) => (value) => setForm((current) => ({ ...current, [key]: value }));
  const editing = Boolean(initial?.id);
  const steps = form.items;
  const setSteps = (next) => setForm((current) => ({ ...current, items: next }));
  const move = (index, delta) => {
    const next = [...steps];
    [next[index], next[index + delta]] = [next[index + delta], next[index]];
    setSteps(next);
  };

  const save = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    const body = {
      kind: form.kind, category: form.category, title: form.title, summary: form.summary, body: form.body,
      reference: form.reference, scope: form.scope,
      items: form.kind === "faq" ? [] : steps.filter((step) => step.text.trim()).map(({ id, text, hint }) => ({ id, text, hint: hint ?? "" })),
      ...(editing ? { revision: initial.revision } : {}),
    };
    try {
      const saved = await api(editing ? `/api/rotinas/itens/${initial.id}` : "/api/rotinas/itens", { method: editing ? "PUT" : "POST", body });
      toast(editing ? "Alterações salvas." : `${KIND[saved.kind].label} criado.`);
      onSaved(saved);
    } catch (failure) {
      setError(failure.message);
      setBusy(false);
    }
  };

  const bodyLabel = { checklist: "Orientações gerais", pop: "Procedimento", faq: "Resposta" }[form.kind];
  return (
    <Dialog
      wide
      title={editing ? "Editar item" : "Novo item"}
      onClose={onClose}
      footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" type="submit" form="routine-form" loading={busy} icon={Check}>Salvar</Button></>}
    >
      <form id="routine-form" className="stack" onSubmit={save}>
        {error && <div className="callout danger" role="alert">{error}</div>}
        <div className="field">
          <span>Tipo</span>
          <div className="segmented" role="radiogroup" aria-label="Tipo">
            {Object.entries(KIND).map(([key, kind]) => (
              <button key={key} type="button" role="radio" aria-checked={form.kind === key} aria-pressed={form.kind === key} onClick={() => set("kind")(key)}>{kind.label}</button>
            ))}
          </div>
        </div>
        <div className="form-grid">
          <Field label={form.kind === "faq" ? "Pergunta" : "Título"}>
            <input className="input" value={form.title} onChange={(event) => set("title")(event.target.value)} required minLength={3} maxLength={160}
              placeholder={form.kind === "faq" ? "Ex.: Como contabilizar o duodécimo da câmara?" : "Ex.: Fechamento mensal da Prefeitura"} />
          </Field>
          <Field label="Assunto">
            <select className="select" value={form.category} onChange={(event) => set("category")(event.target.value)}>
              {Object.entries(CATEGORY).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
          </Field>
        </div>
        {form.kind !== "faq" && (
          <Field label="Resumo" hint="Opcional. Quando usar e para quem.">
            <input className="input" value={form.summary} onChange={(event) => set("summary")(event.target.value)} maxLength={600} />
          </Field>
        )}
        <Field label={bodyLabel} hint={form.kind === "faq" ? "Responda de forma direta, como explicaria a um colega." : "Opcional no checklist."}>
          <textarea className="textarea" rows={form.kind === "checklist" ? 3 : 8} value={form.body} maxLength={20000}
            required={form.kind === "faq"} onChange={(event) => set("body")(event.target.value)} />
        </Field>
        {form.kind !== "faq" && (
          <div className="field">
            <span>Passos{form.kind === "pop" && <em className="sg-optional"> · opcional</em>}</span>
            <ol className="rt-editor">
              {steps.map((step, index) => (
                <li key={step.id ?? `novo-${index}`}>
                  <span className="rt-step-number" aria-hidden="true">{index + 1}</span>
                  <div className="grow stack" style={{ gap: 6 }}>
                    <input className="input" aria-label={`Passo ${index + 1}`} value={step.text} maxLength={300} placeholder="O que fazer"
                      onChange={(event) => setSteps(steps.map((item, at) => (at === index ? { ...item, text: event.target.value } : item)))} />
                    <input className="input rt-hint" aria-label={`Dica do passo ${index + 1}`} value={step.hint ?? ""} maxLength={600} placeholder="Dica ou base normativa (opcional)"
                      onChange={(event) => setSteps(steps.map((item, at) => (at === index ? { ...item, hint: event.target.value } : item)))} />
                  </div>
                  <div className="rt-step-actions">
                    <IconButton label="Subir" icon={ArrowUp} disabled={index === 0} onClick={() => move(index, -1)} />
                    <IconButton label="Descer" icon={ArrowDown} disabled={index === steps.length - 1} onClick={() => move(index, 1)} />
                    <IconButton label="Remover passo" icon={Trash2} onClick={() => setSteps(steps.filter((_, at) => at !== index))} />
                  </div>
                </li>
              ))}
            </ol>
            <Button type="button" size="sm" icon={Plus} disabled={steps.length >= 80} onClick={() => setSteps([...steps, { text: "", hint: "" }])} style={{ width: "fit-content" }}>Adicionar passo</Button>
          </div>
        )}
        <Field label="Base normativa" hint="Opcional. Ex.: Lei 4.320/1964, art. 36; MCASP, Parte II.">
          <input className="input" value={form.reference} onChange={(event) => set("reference")(event.target.value)} maxLength={300} />
        </Field>
        {lead && (!editing || initial.mine) && (
          <div className="field">
            <span>Quem vê</span>
            <div className="segmented" role="radiogroup" aria-label="Quem vê">
              <button type="button" role="radio" aria-checked={form.scope === "pessoal"} aria-pressed={form.scope === "pessoal"} onClick={() => set("scope")("pessoal")}>Só eu</button>
              <button type="button" role="radio" aria-checked={form.scope === "grupo"} aria-pressed={form.scope === "grupo"} onClick={() => set("scope")("grupo")}>Meu grupo</button>
            </div>
          </div>
        )}
      </form>
    </Dialog>
  );
}

// ---------- Iniciar / atribuir ----------

function StartDialog({ item, team, assign, onClose, onDone }) {
  const toast = useToast();
  const profile = useProfile();
  const [reference, setReference] = useState("");
  const [due, setDue] = useState("");
  const [people, setPeople] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const clients = profile.municipalities.flatMap((city) => [city.name, ...city.entities.map((entity) => entity.name)]);

  const submit = async (event) => {
    event.preventDefault();
    if (assign && !people.length) { setError("Escolha ao menos uma pessoa."); return; }
    setBusy(true);
    setError("");
    try {
      const created = await api("/api/rotinas/execucoes", { method: "POST", body: { routine: item.id, reference, due_on: due || null, usernames: assign ? people : [] } });
      toast(assign ? `Rotina atribuída a ${created.length} pessoa(s). Cada uma recebe o aviso no sino.` : "Rotina iniciada em Minhas rotinas.");
      notify();
      onDone();
    } catch (failure) {
      setError(failure.message);
      setBusy(false);
    }
  };

  return (
    <Dialog
      title={assign ? "Atribuir à equipe" : "Iniciar rotina"}
      onClose={onClose}
      footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" type="submit" form="start-form" loading={busy} icon={assign ? Send : Play}>{assign ? "Atribuir" : "Iniciar"}</Button></>}
    >
      <form id="start-form" className="stack" onSubmit={submit}>
        <p className="muted"><strong>{item.title}</strong></p>
        {error && <div className="callout danger" role="alert">{error}</div>}
        <Field label="Referência" hint="Opcional. Cliente e período, para achar depois.">
          <input className="input" value={reference} onChange={(event) => setReference(event.target.value)} maxLength={160} list="routine-clients" placeholder="Ex.: Prefeitura de Itabuna · novembro/2026" />
        </Field>
        <datalist id="routine-clients">{clients.map((name) => <option key={name} value={name} />)}</datalist>
        <Field label="Prazo" hint="Opcional.">
          <input className="input" type="date" value={due} onChange={(event) => setDue(event.target.value)} />
        </Field>
        {assign && (
          <div className="field">
            <span>Para quem</span>
            <div className="stack" style={{ gap: 6 }}>
              {team.map((person) => (
                <label key={person.username} className="check-card">
                  <input type="checkbox" checked={people.includes(person.username)}
                    onChange={(event) => setPeople(event.target.checked ? [...people, person.username] : people.filter((name) => name !== person.username))} />
                  <span>{person.name}{person.lead ? " (líder)" : ""}</span>
                </label>
              ))}
            </div>
          </div>
        )}
      </form>
    </Dialog>
  );
}

// ---------- Pedido de validação automática ao dev ----------
// Vai para o canal de sugestões (Gestão > Sugestões): o dev avalia e transforma o passo em conferência automática.

function ValidationRequest({ item, onClose }) {
  const toast = useToast();
  const [steps, setSteps] = useState([]);
  const [expected, setExpected] = useState("");
  const [source, setSource] = useState("");
  const [frequency, setFrequency] = useState("mensal");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const chosen = item.items.filter((step) => steps.includes(step.id));

  const submit = async (event) => {
    event.preventDefault();
    if (!chosen.length) { setError("Marque ao menos um passo."); return; }
    setBusy(true);
    setError("");
    const problem = [`Quero que o sistema confira automaticamente estes passos do ${KIND[item.kind].label.toLowerCase()} "${item.title}":`,
      ...chosen.map((step) => `- ${step.text}${step.hint ? ` (${step.hint})` : ""}`)].join("\n").slice(0, 4000);
    try {
      const created = await api("/api/sugestoes", { method: "POST", body: {
        kind: "melhoria", area: "Rotinas e POPs", title: `Validação automática: ${item.title}`.slice(0, 120), problem,
        current_process: source, expected, examples: "", rules: item.reference ?? "", frequency,
        reach: { pessoal: "so_eu", grupo: "meu_grupo", padrao: "todos" }[item.scope], impact: "medio",
      } });
      toast(`Pedido enviado como sugestão #${created.number}. Você acompanha em Sugerir melhoria e pelo sino.`);
      window.dispatchEvent(new Event("naap-sugestoes"));
      onClose();
    } catch (failure) {
      setError(failure.message);
      setBusy(false);
    }
  };

  return (
    <Dialog
      title="Pedir validação automática"
      onClose={onClose}
      footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" type="submit" form="validation-form" loading={busy} icon={Send}>Enviar ao dev</Button></>}
    >
      <form id="validation-form" className="stack" onSubmit={submit}>
        <p className="muted">Marque os passos que o sistema poderia conferir sozinho (ex.: saldo do extrato igual ao contábil, prazo do RREO, limite de pessoal). O pedido vai para a equipe de desenvolvimento, que responde pelo canal de sugestões.</p>
        {error && <div className="callout danger" role="alert">{error}</div>}
        <div className="field">
          <span>Passos</span>
          <div className="stack" style={{ gap: 6 }}>
            {item.items.map((step) => (
              <label key={step.id} className="check-card">
                <input type="checkbox" checked={steps.includes(step.id)}
                  onChange={(event) => setSteps(event.target.checked ? [...steps, step.id] : steps.filter((id) => id !== step.id))} />
                <span>{step.text}</span>
              </label>
            ))}
          </div>
        </div>
        <Field label="O que o sistema deveria conferir" hint="A regra: o que comparar, qual limite, o que é erro.">
          <textarea className="textarea" rows={4} value={expected} onChange={(event) => setExpected(event.target.value)} required minLength={10} maxLength={4000}
            placeholder="Ex.: comparar o saldo do extrato do último dia do mês com o saldo contábil da conta e avisar se a diferença passar de R$ 0,01." />
        </Field>
        <Field label="De onde vêm os dados hoje" hint="Sistema, relatório ou planilha que você usa para conferir.">
          <textarea className="textarea" rows={2} value={source} onChange={(event) => setSource(event.target.value)} required minLength={3} maxLength={4000}
            placeholder="Ex.: extrato em PDF do banco e balancete do sistema contábil." />
        </Field>
        <div className="field">
          <span>Com que frequência</span>
          <div className="segmented" role="radiogroup" aria-label="Frequência">
            {Object.entries(FREQUENCY).map(([key, label]) => (
              <button key={key} type="button" role="radio" aria-checked={frequency === key} aria-pressed={frequency === key} onClick={() => setFrequency(key)}>{label}</button>
            ))}
          </div>
        </div>
      </form>
    </Dialog>
  );
}

// ---------- Visualização ----------

function ItemView({ item: summary, lead, team, onClose, onChanged, onEdit, onDuplicate }) {
  const toast = useToast();
  const detail = useLoad(() => api(`/api/rotinas/itens/${summary.id}`), [summary.id]);
  const [starting, setStarting] = useState(null);
  const [validating, setValidating] = useState(false);
  const [busy, setBusy] = useState("");
  const item = detail.data ?? summary;

  const act = async (key, request, message) => {
    setBusy(key);
    try {
      await request();
      toast(message);
      onChanged();
    } catch (failure) {
      toast(failure.message, "error");
    } finally {
      setBusy("");
    }
  };
  const archive = () => {
    if (!confirm(`Arquivar "${item.title}"? Ele sai da biblioteca${item.scope === "grupo" ? " do grupo" : ""}. Rotinas já iniciadas continuam.`)) return;
    act("archive", () => api(`/api/rotinas/itens/${item.id}`, { method: "DELETE" }), "Item arquivado.").then(onClose);
  };
  const propose = (proposed) => act("propose", () => api(`/api/rotinas/itens/${item.id}/proposta`, { method: "POST", body: { proposed } }),
    proposed ? "Proposta enviada à administração. Você recebe a resposta no sino." : "Proposta retirada.");
  const Icon = KIND[item.kind].icon;

  return (
    <Dialog
      drawer
      title={KIND[item.kind].label}
      onClose={onClose}
      footer={(
        <>
          {item.kind !== "faq" && <Button variant="primary" icon={Play} onClick={() => setStarting("me")}>Iniciar</Button>}
          {item.kind !== "faq" && lead && team.length > 0 && <Button icon={UserPlus} onClick={() => setStarting("team")}>Atribuir</Button>}
          {item.editable && <Button icon={Pencil} disabled={!detail.data} onClick={() => onEdit(detail.data)}>Editar</Button>}
          <Button variant="ghost" icon={Copy} disabled={!detail.data} onClick={() => onDuplicate(detail.data)}>Duplicar</Button>
        </>
      )}
    >
      {detail.loading && !detail.data ? <LoadingCard /> : (
        <div className="stack">
          <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
            <Icon size={18} aria-hidden="true" />
            <Badge tone="neutral" plain>{CATEGORY[item.category]}</Badge>
            <ScopeBadge item={item} />
          </div>
          <h3 className="rt-title">{item.title}</h3>
          <RoutineContent item={item} />
          {item.proposal === "recusada" && item.review_note && <Callout tone="warning">Resposta da administração: {item.review_note}</Callout>}
          {item.kind !== "faq" && detail.data?.items.length > 0 && (
            <div className="rt-automate">
              <Wand2 size={18} aria-hidden="true" />
              <div className="grow">
                <strong>Algum passo dá para o sistema conferir sozinho?</strong>
                <span className="subtle">Peça ao dev uma validação automática. O pedido entra no canal de sugestões.</span>
              </div>
              <Button size="sm" onClick={() => setValidating(true)}>Pedir validação</Button>
            </div>
          )}
          {item.editable && (
            <div className="row rt-manage">
              {lead && item.scope === "grupo" && (item.proposal === "pendente"
                ? <Button size="sm" icon={Undo2} loading={busy === "propose"} onClick={() => propose(false)}>Retirar proposta de padrão</Button>
                : <Button size="sm" icon={Send} loading={busy === "propose"} onClick={() => propose(true)}>Propor como padrão para todos os grupos</Button>)}
              <Button size="sm" variant="ghost" icon={Archive} loading={busy === "archive"} onClick={archive}>Arquivar</Button>
            </div>
          )}
        </div>
      )}
      {validating && <ValidationRequest item={detail.data} onClose={() => setValidating(false)} />}
      {starting && <StartDialog item={item} team={team} assign={starting === "team"} onClose={() => setStarting(null)} onDone={() => { setStarting(null); onClose(); onChanged("tarefas"); }} />}
    </Dialog>
  );
}

// ---------- Execuções ----------

function Progress({ done, total }) {
  const percent = total ? Math.round((done / total) * 100) : 0;
  return (
    <div className="rt-progress" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done} aria-label={`${done} de ${total} passos`}>
      <span style={{ width: `${percent}%` }} />
    </div>
  );
}

function dueTone(run) {
  if (run.status === "concluida" || !run.due_on) return null;
  const days = (new Date(run.due_on + "T23:59:59") - Date.now()) / 86400000;
  if (days < 0) return ["Atrasada", "danger"];
  if (days < 3) return ["Vence em breve", "warning"];
  return null;
}

function RunCard({ run: initial, lead, onRemoved }) {
  const toast = useToast();
  const [run, setRun] = useState(initial);
  const [open, setOpen] = useState(initial.status === "aberta" && Boolean(initial.assigned_by) && initial.done === 0);
  const [notes, setNotes] = useState({});
  const [saving, setSaving] = useState("");
  useEffect(() => setRun(initial), [initial]);
  const alert = dueTone(run);

  const toggle = async (step, done) => {
    setSaving(step.id);
    try {
      const note = notes[step.id];
      const updated = await api(`/api/rotinas/execucoes/${run.id}`, { method: "PATCH", body: { step: step.id, done, ...(note !== undefined ? { note } : {}) } });
      setRun(updated);
      if (updated.status === "concluida" && run.status !== "concluida") toast(`Rotina concluída: ${updated.title}.`);
      notify();
    } catch (failure) {
      toast(failure.message, "error");
    } finally {
      setSaving("");
    }
  };
  const remove = async () => {
    if (!confirm(`Excluir a rotina "${run.title}"${run.reference ? ` (${run.reference})` : ""}?`)) return;
    try {
      await api(`/api/rotinas/execucoes/${run.id}`, { method: "DELETE" });
      onRemoved(run.id);
      notify();
    } catch (failure) {
      toast(failure.message, "error");
    }
  };

  return (
    <li className={`rt-run${run.status === "concluida" ? " done" : ""}`}>
      <button type="button" className="rt-run-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <div className="grow">
          <strong>{run.title}</strong>
          <span className="subtle">
            {[run.reference, run.assigned_by && `atribuída por ${run.assigned_by}`, run.due_on && `prazo ${formatDate(run.due_on)}`].filter(Boolean).join(" · ") || `iniciada ${timeAgo(run.created_at)}`}
          </span>
          <Progress done={run.done} total={run.total} />
        </div>
        <div className="rt-run-side">
          {alert ? <Badge tone={alert[1]}>{alert[0]}</Badge> : run.status === "concluida" ? <Badge tone="success">Concluída</Badge> : null}
          <span className="num">{run.done}/{run.total}</span>
        </div>
      </button>
      {open && (
        <div className="rt-run-body">
          <ul className="plain-list stack" style={{ gap: 6 }}>
            {run.items.map((step) => (
              <li key={step.id} className={`rt-check${step.done ? " checked" : ""}`}>
                <label className="check-card">
                  <input type="checkbox" checked={step.done} disabled={saving === step.id} onChange={(event) => toggle(step, event.target.checked)} />
                  <span className="grow">
                    <span className="rt-step-text">{step.text}</span>
                    {step.hint && <small>{step.hint}</small>}
                    {step.done && step.done_at && <small>Feito por {step.done_by} · {timeAgo(step.done_at)}</small>}
                  </span>
                </label>
                {notes[step.id] !== undefined || step.note ? (
                  <input className="input rt-note" aria-label={`Observação: ${step.text}`} placeholder="Observação" maxLength={500}
                    value={notes[step.id] ?? step.note ?? ""} onChange={(event) => setNotes({ ...notes, [step.id]: event.target.value })}
                    onBlur={() => notes[step.id] !== undefined && notes[step.id] !== (step.note ?? "") && toggle(step, step.done)} />
                ) : (
                  <button type="button" className="link-btn rt-add-note" onClick={() => setNotes({ ...notes, [step.id]: "" })}>Adicionar observação</button>
                )}
              </li>
            ))}
          </ul>
          {(lead || !run.assigned_by) && (
            <div className="row" style={{ justifyContent: "flex-end" }}>
              <Button size="sm" variant="ghost" icon={Trash2} onClick={remove}>Excluir</Button>
            </div>
          )}
        </div>
      )}
    </li>
  );
}

function RunList({ runs, lead, empty, onRemoved }) {
  const open = runs.filter((run) => run.status === "aberta");
  const done = runs.filter((run) => run.status === "concluida");
  if (!runs.length) return <Card>{empty}</Card>;
  return (
    <div className="stack">
      {open.length > 0 && <ul className="plain-list rt-runs">{open.map((run) => <RunCard key={run.id} run={run} lead={lead} onRemoved={onRemoved} />)}</ul>}
      {done.length > 0 && (
        <details className="rt-done">
          <summary>Concluídas nos últimos 120 dias ({done.length})</summary>
          <ul className="plain-list rt-runs">{done.map((run) => <RunCard key={run.id} run={run} lead={lead} onRemoved={onRemoved} />)}</ul>
        </details>
      )}
    </div>
  );
}

// ---------- Perguntar ----------

function AnswerCard({ entry, onSource, onTurnIntoFaq }) {
  const answer = entry.answer;
  const [label, tone] = CONFIDENCE[answer.confidence] ?? CONFIDENCE.media;
  return (
    <Card className="rt-answer">
      <div className="spread" style={{ alignItems: "flex-start", gap: 12 }}>
        <strong className="rt-question">{entry.question}</strong>
        <Badge tone={tone}>{label}</Badge>
      </div>
      <div className="rt-body">{answer.text}</div>
      {answer.sources?.length > 0 && (
        <div className="rt-meta">
          <span className="overline">Da base da equipe</span>
          <div className="chips">{answer.sources.map((source) => <button key={source.id} type="button" className="chip" onClick={() => onSource(source)}>{source.title}</button>)}</div>
        </div>
      )}
      {answer.norms?.length > 0 && <p className="subtle rt-ref"><BookOpen size={14} aria-hidden="true" /> {answer.norms.join("; ")}</p>}
      {answer.check?.length > 0 && (
        <Callout tone="warning"><strong>Confira antes de aplicar</strong><ul className="rt-list">{answer.check.map((item) => <li key={item}>{item}</li>)}</ul></Callout>
      )}
      <div className="spread">
        <span className="subtle" style={{ fontSize: 12.5 }}>{entry.author ? `${entry.author} · ` : ""}{timeAgo(entry.created_at)} · resposta gerada por IA, revise antes de usar</span>
        {onTurnIntoFaq && <Button size="sm" variant="ghost" icon={Plus} onClick={() => onTurnIntoFaq(entry)}>Salvar como dúvida frequente</Button>}
      </div>
    </Card>
  );
}

function Ask({ ai, items, history, onSource, onTurnIntoFaq, reloadHistory }) {
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [latest, setLatest] = useState(null);
  const query = question.trim().toLowerCase();
  const matches = useMemo(() => {
    if (query.length < 4) return [];
    const words = query.split(/\s+/).filter((word) => word.length > 3);
    return items.filter((item) => words.some((word) => `${item.title} ${item.summary}`.toLowerCase().includes(word))).slice(0, 5);
  }, [items, query]);

  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const saved = await api("/api/rotinas/perguntas", { method: "POST", body: { question } });
      setLatest(saved);
      setQuestion("");
      reloadHistory();
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack">
      <Card title="Pergunte à base" description="A IA responde primeiro com as dúvidas frequentes, POPs e checklists que você vê aqui, e depois com o que sabe de MCASP, NBC TSP, Lei 4.320, LRF e Lei 14.133. Sempre confira antes de aplicar.">
        <form className="stack" onSubmit={submit}>
          {!ai && <Callout tone="warning">A IA ainda não foi configurada no servidor. Você pode consultar a base pela busca da Biblioteca.</Callout>}
          <textarea className="textarea" rows={3} value={question} onChange={(event) => setQuestion(event.target.value)} maxLength={2000} minLength={5} required
            placeholder="Ex.: Posso inscrever em restos a pagar um empenho sem disponibilidade de caixa no último ano de mandato?" />
          {matches.length > 0 && (
            <div className="rt-meta">
              <span className="overline">Já existe na base</span>
              <div className="chips">{matches.map((item) => <button key={item.id} type="button" className="chip" onClick={() => onSource(item)}>{item.title}</button>)}</div>
            </div>
          )}
          {error && <div className="callout danger" role="alert">{error}</div>}
          <div className="row" style={{ justifyContent: "flex-end" }}>
            <Button variant="primary" type="submit" icon={Sparkles} loading={busy} disabled={!ai || question.trim().length < 5}>{busy ? "Consultando…" : "Perguntar"}</Button>
          </div>
        </form>
      </Card>
      {latest && <AnswerCard entry={latest} onSource={onSource} onTurnIntoFaq={onTurnIntoFaq} />}
      {history.filter((entry) => entry.id !== latest?.id).length > 0 && (
        <details className="rt-done">
          <summary>Minhas perguntas anteriores</summary>
          <div className="stack">
            {history.filter((entry) => entry.id !== latest?.id).map((entry) => <AnswerCard key={entry.id} entry={entry} onSource={onSource} onTurnIntoFaq={onTurnIntoFaq} />)}
          </div>
        </details>
      )}
    </div>
  );
}

// ---------- Página ----------

export default function Routines() {
  const profile = useProfile();
  const lead = profile.role === "lider";
  const library = useLoad(() => api("/api/rotinas"));
  const runs = useLoad(() => api("/api/rotinas/execucoes"));
  const questions = useLoad(() => api("/api/rotinas/perguntas"));
  const [tab, setTab] = useState("tarefas");
  const [kind, setKind] = useState("");
  const [search, setSearch] = useState("");
  const [viewing, setViewing] = useState(null);
  const [editing, setEditing] = useState(null);
  const items = library.data?.items ?? [];
  const team = (library.data?.team ?? []);
  const mine = runs.data?.mine ?? [];
  const openCount = mine.filter((run) => run.status === "aberta").length;

  const filtered = useMemo(() => {
    const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return items.filter((item) => (!kind || item.kind === kind)
      && words.every((word) => `${item.title} ${item.summary} ${item.reference} ${CATEGORY[item.category]}`.toLowerCase().includes(word)));
  }, [items, kind, search]);
  const sections = useMemo(() => ["padrao", "grupo", "pessoal"].map((scope) => [scope, filtered.filter((item) => item.scope === scope)]).filter(([, list]) => list.length), [filtered]);

  const changed = (nextTab) => {
    library.reload();
    runs.reload();
    if (typeof nextTab === "string") setTab(nextTab);
  };
  const removeRun = () => runs.reload();
  const openSource = (source) => setViewing(items.find((item) => item.id === source.id) ?? source);
  const turnIntoFaq = (entry) => setEditing({
    kind: "faq", category: "outro", title: entry.question.slice(0, 160), body: entry.answer.text, reference: (entry.answer.norms ?? []).join("; ").slice(0, 300),
    scope: lead ? "grupo" : "pessoal",
  });

  const tabs = [
    ["tarefas", `Minhas rotinas${openCount ? ` (${openCount})` : ""}`],
    ["biblioteca", "Biblioteca"],
    ["perguntar", "Perguntar"],
    ...(lead ? [["equipe", "Equipe"]] : []),
  ];

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <p className="overline">Organização</p>
          <h1>Rotinas e POPs</h1>
          <p>Checklists de fechamento e conferência, procedimentos da equipe e dúvidas frequentes num só lugar.{lead ? " Publique para o grupo, atribua à equipe e proponha o que funciona como padrão." : ""}</p>
        </div>
        <Button variant="primary" icon={Plus} onClick={() => setEditing({ scope: lead ? "grupo" : "pessoal" })}>Novo item</Button>
      </header>
      <div className="segmented" role="group" aria-label="Seção">
        {tabs.map(([key, label]) => <button key={key} type="button" aria-pressed={tab === key} onClick={() => setTab(key)}>{label}</button>)}
      </div>

      {tab === "tarefas" && (runs.loading && !runs.data ? <LoadingCard lines={4} /> : runs.error ? <Card><Empty title="Não foi possível carregar">{runs.error.message}</Empty></Card> : (
        <RunList runs={mine} lead={lead} onRemoved={removeRun} empty={(
          <Empty title="Nenhuma rotina em andamento" action={<Button icon={ListChecks} onClick={() => setTab("biblioteca")}>Abrir a biblioteca</Button>}>
            Escolha um checklist na biblioteca e clique em Iniciar. As rotinas que o líder atribuir a você também aparecem aqui.
          </Empty>
        )} />
      ))}

      {tab === "biblioteca" && (library.loading && !library.data ? <LoadingCard lines={5} /> : library.error ? <Card><Empty title="Não foi possível carregar">{library.error.message}</Empty></Card> : (
        <div className="stack">
          <div className="rt-toolbar">
            <label className="input-icon grow">
              <Search size={18} aria-hidden="true" />
              <input className="input" type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar título, assunto ou norma" aria-label="Buscar na biblioteca" />
            </label>
            <div className="chips" role="group" aria-label="Tipo">
              <button type="button" className="chip" aria-pressed={!kind} onClick={() => setKind("")}>Todos</button>
              {Object.entries(KIND).map(([key, value]) => <button key={key} type="button" className="chip" aria-pressed={kind === key} onClick={() => setKind(kind === key ? "" : key)}>{value.label}</button>)}
            </div>
          </div>
          {sections.length === 0 ? <Card><Empty title="Nada encontrado">Ajuste a busca ou crie um item novo.</Empty></Card> : sections.map(([scope, list]) => (
            <Card key={scope} flush title={{ padrao: "Procedimentos padrão", grupo: `Do grupo${profile.group ? ` · ${profile.group}` : ""}`, pessoal: "Meus itens" }[scope]}
              description={{ padrao: "Aprovados pela administração para todos os grupos.", grupo: "Publicados pelo contador-líder para o grupo.", pessoal: "Só você vê." }[scope]}>
              <ul className="list">
                {list.map((item) => {
                  const Icon = KIND[item.kind].icon;
                  return (
                    <li key={item.id}>
                      <button type="button" className="list-item" onClick={() => setViewing(item)}>
                        <span className="metric-icon" aria-hidden="true"><Icon size={18} /></span>
                        <div className="grow">
                          <strong>{item.title}</strong>
                          <div className="meta">{KIND[item.kind].label} · {CATEGORY[item.category]}{item.steps ? ` · ${item.steps} passos` : ""}{item.scope !== "pessoal" ? ` · ${item.author}` : ""}</div>
                        </div>
                        {item.proposal === "pendente" && <Badge tone="warning">Proposto</Badge>}
                        {item.proposal === "recusada" && <Badge tone="neutral">Não aprovado</Badge>}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </Card>
          ))}
        </div>
      ))}

      {tab === "perguntar" && (
        <Ask ai={library.data?.ai} items={items} history={questions.data?.mine ?? []} onSource={openSource} onTurnIntoFaq={turnIntoFaq} reloadHistory={questions.reload} />
      )}

      {tab === "equipe" && lead && (
        <div className="grid grid-main">
          <div className="stack">
            <Card title="Rotinas da equipe" description="Abertas e concluídas nos últimos 120 dias, de quem está no seu grupo." />
            {runs.loading && !runs.data ? <LoadingCard /> : (
              <RunList runs={runs.data?.team ?? []} lead onRemoved={removeRun} empty={(
                <Empty title="Nenhuma rotina atribuída" action={<Button icon={Users} onClick={() => setTab("biblioteca")}>Escolher na biblioteca</Button>}>
                  Abra um checklist na biblioteca e use Atribuir para mandar à equipe com prazo.
                </Empty>
              )} />
            )}
          </div>
          <div className="stack">
            <Card title="Dúvidas da equipe" description="Perguntas recentes feitas à IA. As que se repetem viram dúvida frequente do grupo." />
            {(questions.data?.team ?? []).length === 0 ? <Card><Empty title="Sem perguntas ainda">Quando a equipe usar Perguntar, as dúvidas aparecem aqui.</Empty></Card>
              : questions.data.team.slice(0, 20).map((entry) => <AnswerCard key={entry.id} entry={entry} onSource={openSource} onTurnIntoFaq={turnIntoFaq} />)}
          </div>
        </div>
      )}

      {viewing && (
        <ItemView item={viewing} lead={lead} team={team} onClose={() => setViewing(null)} onChanged={changed}
          onEdit={(item) => { setViewing(null); setEditing(item); }}
          onDuplicate={(item) => { setViewing(null); setEditing({ ...item, id: undefined, title: `${item.title} (cópia)`.slice(0, 160), scope: "pessoal", items: item.items.map(({ text, hint }) => ({ text, hint })) }); }} />
      )}
      {editing && <Editor initial={editing} lead={lead} onClose={() => setEditing(null)} onSaved={(saved) => { setEditing(null); library.reload(); setTab("biblioteca"); setViewing(saved); }} />}
    </div>
  );
}
