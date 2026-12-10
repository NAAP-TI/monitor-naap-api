import { useEffect, useMemo, useState } from "react";
import { AlertOctagon, AlertTriangle, Archive, CalendarClock, ExternalLink, Gavel, Info, Megaphone, Plus, Server } from "lucide-react";
import { api } from "../api.js";
import { useProfile } from "../App.jsx";
import { SEEN_KEY } from "../components/Shell.jsx";
import {
  Badge, Button, Card, Dialog, Empty, Field, IconButton, LoadingCard, ROLE, displayName, formatDate, timeAgo, useLoad, useToast,
} from "../components/ui.jsx";

export const KINDS = {
  licitacao: { label: "Nova licitação", icon: Gavel },
  prazo: { label: "Prazo", icon: CalendarClock },
  servico: { label: "Serviço crítico", icon: Server },
  geral: { label: "Geral", icon: Megaphone },
};
const SEVERITY = {
  info: { label: "Informativo", tone: "info", icon: Info },
  atencao: { label: "Atenção", tone: "warning", icon: AlertTriangle },
  critico: { label: "Crítico", tone: "danger", icon: AlertOctagon },
};

export function NoticeItem({ notice, compact, onArchive }) {
  const Kind = KINDS[notice.kind]?.icon ?? Megaphone;
  const severity = SEVERITY[notice.severity];
  return (
    <article className="notice">
      <span className={`notice-icon ${notice.severity}`} aria-hidden="true"><Kind size={20} /></span>
      <div style={{ minWidth: 0 }}>
        <div className="spread" style={{ alignItems: "flex-start" }}>
          <h3>{notice.title}</h3>
          {onArchive && <IconButton label="Arquivar aviso" icon={Archive} onClick={() => onArchive(notice)} />}
        </div>
        {!compact && notice.body && <p className="notice-body">{notice.body}</p>}
        <div className="notice-meta">
          {notice.severity !== "info" && <Badge tone={severity.tone}>{severity.label}</Badge>}
          <Badge tone="neutral" plain>{KINDS[notice.kind]?.label}</Badge>
          {notice.client && <span>{notice.client}</span>}
          {notice.due_on && <span>Prazo: <strong>{formatDate(notice.due_on)}</strong></span>}
          <span>{displayName(notice.author)} · {timeAgo(notice.created_at)}</span>
          {!compact && <span>{notice.scope}</span>}
          {notice.link && !compact && (
            <a href={notice.link} target="_blank" rel="noopener noreferrer" className="row" style={{ gap: 4 }}>
              Abrir fonte <ExternalLink size={14} aria-hidden="true" />
            </a>
          )}
        </div>
      </div>
    </article>
  );
}

function NoticeForm({ onClose, onCreated }) {
  const profile = useProfile();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const groups = useLoad(() => (profile.role === "admin" ? api("/api/gestao") : Promise.resolve([])));
  const clients = profile.municipalities.flatMap((city) => [city.name, ...city.entities.map((entity) => entity.name)]);

  const submit = async (event) => {
    event.preventDefault();
    const form = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    setError("");
    try {
      const created = await api("/api/avisos", {
        method: "POST",
        body: {
          kind: form.kind, severity: form.severity, title: form.title, body: form.body, client: form.client,
          link: form.link, due_on: form.due_on || null, ...(profile.role === "admin" ? { group_id: form.group_id || null } : {}),
        },
      });
      toast(`Aviso publicado para ${created.scope === "Todos os grupos" ? "todos os grupos" : created.scope}.`);
      onCreated(created);
    } catch (failure) {
      setError(failure.message);
      setBusy(false);
    }
  };

  return (
    <Dialog
      title="Publicar aviso"
      onClose={onClose}
      wide
      footer={<>
        <Button onClick={onClose}>Cancelar</Button>
        <Button variant="primary" type="submit" form="notice-form" loading={busy} icon={Megaphone}>Publicar</Button>
      </>}
    >
      <form id="notice-form" className="stack" onSubmit={submit}>
        {error && <div className="callout danger" role="alert">{error}</div>}
        <div className="form-grid">
          <Field label="Tipo">
            <select className="select" name="kind" defaultValue="licitacao">
              {Object.entries(KINDS).map(([key, kind]) => <option key={key} value={key}>{kind.label}</option>)}
            </select>
          </Field>
          <Field label="Prioridade">
            <select className="select" name="severity" defaultValue="info">
              {Object.entries(SEVERITY).map(([key, item]) => <option key={key} value={key}>{item.label}</option>)}
            </select>
          </Field>
          {profile.role === "admin" && (
            <Field label="Público">
              <select className="select" name="group_id" defaultValue="">
                <option value="">Todos os grupos</option>
                {(groups.data ?? []).map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}
              </select>
            </Field>
          )}
        </div>
        <Field label="Título" hint="Seja direto: o que aconteceu e para quem.">
          <input className="input" name="title" required minLength={3} maxLength={140} placeholder="Ex.: Pregão de merenda publicado em Aurora Modelo" autoFocus />
        </Field>
        <div className="form-grid">
          <Field label="Cliente relacionado" hint="Opcional">
            <input className="input" name="client" list="notice-clients" maxLength={140} placeholder="Prefeitura ou entidade" />
          </Field>
          <Field label="Prazo" hint="Opcional, aparece em Próximos prazos">
            <input className="input" name="due_on" type="date" />
          </Field>
        </div>
        <datalist id="notice-clients">{clients.map((name) => <option key={name} value={name} />)}</datalist>
        <Field label="Detalhes" hint="Até 2.000 caracteres.">
          <textarea className="textarea" name="body" maxLength={2000} placeholder="Contexto, valores, documentos exigidos, quem precisa agir…" />
        </Field>
        <Field label="Link da fonte" hint="Opcional. Use um endereço https, como o edital no PNCP.">
          <input className="input" name="link" type="url" pattern="https://.+" maxLength={500} placeholder="https://pncp.gov.br/…" />
        </Field>
      </form>
    </Dialog>
  );
}

export default function Notices() {
  const profile = useProfile();
  const toast = useToast();
  const list = useLoad(() => api("/api/avisos"));
  const [filter, setFilter] = useState("todos");
  const [creating, setCreating] = useState(false);
  const [items, setItems] = useState(null);

  useEffect(() => { if (list.data) setItems(list.data); }, [list.data]);
  useEffect(() => { localStorage.setItem(SEEN_KEY, String(Date.now())); }, []);

  const visible = useMemo(() => (items ?? []).filter((item) => (
    filter === "todos" ? true : filter === "meus" ? item.mine : filter === "critico" ? item.severity === "critico" : item.kind === filter
  )), [items, filter]);

  const canArchive = (item) => profile.role === "admin" || item.mine || (profile.role === "lider" && item.scope === profile.group);
  const archive = async (item) => {
    try {
      await api(`/api/avisos/${item.id}`, { method: "DELETE" });
      setItems((current) => current.filter((entry) => entry.id !== item.id));
      toast("Aviso arquivado.");
    } catch (failure) {
      toast(failure.message, "error");
    }
  };

  const filters = [["todos", "Todos"], ["licitacao", "Licitações"], ["prazo", "Prazos"], ["servico", "Serviços"], ["critico", "Críticos"], ["meus", "Publicados por mim"]];

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <p className="overline">{profile.role === "admin" ? "Todos os grupos" : profile.group}</p>
          <h1>Avisos</h1>
          <p>Novas licitações dos clientes, prazos e instabilidades de serviços. Tudo que a equipe precisa saber, num só mural.</p>
        </div>
        <Button variant="primary" icon={Plus} onClick={() => setCreating(true)}>Publicar aviso</Button>
      </header>

      <div className="segmented" role="group" aria-label="Filtrar avisos">
        {filters.map(([key, label]) => (
          <button key={key} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)}>{label}</button>
        ))}
      </div>

      {list.loading && !items ? <LoadingCard lines={6} /> : list.error ? (
        <Card><Empty title="Não foi possível carregar os avisos">{list.error.message}</Empty></Card>
      ) : (
        <Card flush>
          {visible.length === 0 ? (
            <Empty title={filter === "todos" ? "O mural está vazio" : "Nada neste filtro"} action={<Button variant="secondary" icon={Plus} onClick={() => setCreating(true)}>Publicar o primeiro</Button>}>
              Avisos ajudam o grupo a não perder licitações e prazos. {ROLE[profile.role].label}s também podem publicar.
            </Empty>
          ) : (
            <div className="enter">{visible.map((item) => <NoticeItem key={item.id} notice={item} onArchive={canArchive(item) ? archive : undefined} />)}</div>
          )}
        </Card>
      )}

      {creating && <NoticeForm onClose={() => setCreating(false)} onCreated={(created) => { setItems((current) => [created, ...(current ?? [])]); setCreating(false); }} />}
    </div>
  );
}
