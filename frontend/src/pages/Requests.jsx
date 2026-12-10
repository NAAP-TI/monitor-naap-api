import { useMemo, useState } from "react";
import { Check, Inbox, MessageSquareReply, Send, X } from "lucide-react";
import { api } from "../api.js";
import { useProfile } from "../App.jsx";
import { Badge, Button, Card, Dialog, Empty, Field, LoadingCard, displayName, initials, timeAgo, useLoad, useToast } from "../components/ui.jsx";

const STATUS = {
  pending: ["Aguardando", "warning"],
  answered: ["Respondida", "success"],
  declined: ["Recusada", "neutral"],
};

function NewRequest({ onClose, onCreated }) {
  const profile = useProfile();
  const toast = useToast();
  const people = useLoad(() => api("/api/pessoas"));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const groups = useMemo(() => Object.entries((people.data ?? []).reduce((acc, person) => {
    (acc[person.group] ??= []).push(person);
    return acc;
  }, {})), [people.data]);
  const clients = profile.municipalities.flatMap((city) => [city.name, ...city.entities.map((entity) => entity.name)]);

  const submit = async (event) => {
    event.preventDefault();
    const form = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    setError("");
    try {
      const created = await api("/api/solicitacoes", { method: "POST", body: form });
      toast(`Solicitação enviada para ${displayName(created.target.name)}.`);
      onCreated();
    } catch (failure) {
      setError(failure.message);
      setBusy(false);
    }
  };

  return (
    <Dialog
      title="Nova solicitação"
      onClose={onClose}
      footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" type="submit" form="request-form" loading={busy} icon={Send}>Enviar</Button></>}
    >
      <form id="request-form" className="stack" onSubmit={submit}>
        <p className="muted" style={{ fontSize: 14 }}>Peça informações sobre um cliente da carteira de outro contador. A pessoa recebe a solicitação aqui no NAAP Monitor e responde por escrito.</p>
        {error && <div className="callout danger" role="alert">{error}</div>}
        <Field label="Para quem">
          <select className="select" name="target" required defaultValue="" disabled={people.loading}>
            <option value="" disabled>{people.loading ? "Carregando pessoas…" : "Escolha um contador"}</option>
            {groups.map(([group, members]) => (
              <optgroup key={group} label={group}>
                {members.map((person) => <option key={person.username} value={person.username}>{displayName(person.name)}{person.lead ? " (líder)" : ""}</option>)}
              </optgroup>
            ))}
          </select>
        </Field>
        <Field label="Cliente" hint="Opcional. Prefeitura ou entidade sobre a qual você precisa saber.">
          <input className="input" name="client" maxLength={140} list="request-clients" />
        </Field>
        <datalist id="request-clients">{clients.map((name) => <option key={name} value={name} />)}</datalist>
        <Field label="Assunto">
          <input className="input" name="subject" required minLength={3} maxLength={140} placeholder="Ex.: Situação do balancete de outubro" />
        </Field>
        <Field label="Mensagem">
          <textarea className="textarea" name="message" required maxLength={2000} placeholder="Explique o que você precisa e até quando." />
        </Field>
      </form>
    </Dialog>
  );
}

function Answer({ request, onClose, onDone }) {
  const toast = useToast();
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState("");
  const send = async (decision) => {
    setBusy(decision);
    try {
      await api(`/api/solicitacoes/${request.id}/resposta`, { method: "POST", body: { decision, reply } });
      toast(decision === "answered" ? "Resposta enviada." : "Solicitação recusada.");
      onDone();
    } catch (failure) {
      toast(failure.message, "error");
      setBusy("");
    }
  };
  return (
    <Dialog
      title="Responder solicitação"
      onClose={onClose}
      footer={<>
        <Button icon={X} loading={busy === "declined"} disabled={!!busy} onClick={() => send("declined")}>Recusar</Button>
        <Button variant="primary" icon={Check} loading={busy === "answered"} disabled={!!busy || !reply.trim()} onClick={() => send("answered")}>Enviar resposta</Button>
      </>}
    >
      <div className="stack">
        <div className="callout info">
          <div>
            <strong>{request.subject}</strong>
            <p style={{ marginTop: 4, whiteSpace: "pre-wrap" }}>{request.message}</p>
            <p style={{ marginTop: 8, fontSize: 13 }}>{displayName(request.requester.name)} · {request.requester.group}{request.client ? ` · ${request.client}` : ""}</p>
          </div>
        </div>
        <Field label="Sua resposta" hint="A pessoa vê a resposta na aba Enviadas.">
          <textarea className="textarea" value={reply} onChange={(event) => setReply(event.target.value)} maxLength={2000} autoFocus />
        </Field>
      </div>
    </Dialog>
  );
}

function RequestRow({ request, side, onAnswer }) {
  const other = side === "received" ? request.requester : request.target;
  const [label, tone] = STATUS[request.status];
  return (
    <li className="notice" style={{ gridTemplateColumns: "auto minmax(0,1fr)" }}>
      <span className="avatar sm plum" aria-hidden="true">{initials(other.name)}</span>
      <div style={{ minWidth: 0 }}>
        <div className="spread" style={{ alignItems: "flex-start" }}>
          <div>
            <h3>{request.subject}</h3>
            <p className="subtle" style={{ fontSize: 13 }}>{side === "received" ? "De" : "Para"} {displayName(other.name)} · {other.group}{request.client ? ` · ${request.client}` : ""} · {timeAgo(request.created_at)}</p>
          </div>
          <Badge tone={tone}>{label}</Badge>
        </div>
        <p className="notice-body">{request.message}</p>
        {request.reply && (
          <div className="callout success" style={{ marginTop: 12 }}>
            <MessageSquareReply size={18} aria-hidden="true" />
            <div style={{ whiteSpace: "pre-wrap" }}>{request.reply}</div>
          </div>
        )}
        {side === "received" && request.status === "pending" && (
          <div className="row" style={{ marginTop: 12 }}><Button size="sm" variant="primary" icon={MessageSquareReply} onClick={() => onAnswer(request)}>Responder</Button></div>
        )}
      </div>
    </li>
  );
}

export default function Requests() {
  const data = useLoad(() => api("/api/solicitacoes"));
  const [tab, setTab] = useState("received");
  const [creating, setCreating] = useState(false);
  const [answering, setAnswering] = useState(null);
  const list = data.data?.[tab] ?? [];
  const pending = data.data?.received.filter((item) => item.status === "pending").length ?? 0;

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <p className="overline">Entre carteiras</p>
          <h1>Solicitações</h1>
          <p>Precisa de uma informação de um cliente que está com outro contador? Peça por aqui e mantenha o histórico registrado.</p>
        </div>
        <Button variant="primary" icon={Send} onClick={() => setCreating(true)}>Nova solicitação</Button>
      </header>
      <div className="segmented" role="group" aria-label="Caixa">
        <button type="button" aria-pressed={tab === "received"} onClick={() => setTab("received")}>Recebidas{pending ? ` (${pending})` : ""}</button>
        <button type="button" aria-pressed={tab === "sent"} onClick={() => setTab("sent")}>Enviadas</button>
      </div>
      {data.loading ? <LoadingCard lines={5} /> : data.error ? <Card><Empty title="Não foi possível carregar">{data.error.message}</Empty></Card> : (
        <Card flush>
          {list.length === 0 ? (
            <Empty title={tab === "received" ? "Nenhuma solicitação recebida" : "Você ainda não enviou solicitações"}>
              {tab === "received" ? "Quando alguém pedir informações sobre um cliente seu, a solicitação aparece aqui." : "Use Nova solicitação para pedir informações a outro contador."}
            </Empty>
          ) : <ul className="list enter">{list.map((request) => <RequestRow key={request.id} request={request} side={tab} onAnswer={setAnswering} />)}</ul>}
        </Card>
      )}
      {creating && <NewRequest onClose={() => setCreating(false)} onCreated={() => { setCreating(false); setTab("sent"); data.reload(); }} />}
      {answering && <Answer request={answering} onClose={() => setAnswering(null)} onDone={() => { setAnswering(null); data.reload(); }} />}
    </div>
  );
}
