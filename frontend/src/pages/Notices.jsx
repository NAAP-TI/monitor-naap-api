import { useEffect, useMemo, useState } from "react";
import { AlertOctagon, AlertTriangle, Archive, ArchiveRestore, CalendarClock, ExternalLink, Gavel, Info, Megaphone, Plus, RefreshCw, Server, Sparkles, Trash2, Wrench } from "lucide-react";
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
  manutencao: { label: "Manutenção programada", icon: Wrench, system: true },
  novidade: { label: "Novidade", icon: Sparkles, system: true },
  atualizacao: { label: "Atualização do sistema", icon: RefreshCw, system: true },
};
/** Comunicados do sistema: só a administração geral publica e valem para todos os grupos. */
export const isSystem = (notice) => Boolean(KINDS[notice.kind]?.system);
const WORK_KINDS = Object.entries(KINDS).filter(([, kind]) => !kind.system);
const SYSTEM_KINDS = Object.entries(KINDS).filter(([, kind]) => kind.system);
/** Comunicado do sistema ainda relevante: publicado há até 14 dias ou com data futura. */
export const activeSystem = (notice) => isSystem(notice) && (
  (notice.due_on && notice.due_on >= new Date().toISOString().slice(0, 10))
  || Date.now() - new Date(notice.created_at).getTime() < 14 * 86400000);
const SEVERITY = {
  info: { label: "Informativo", tone: "info", icon: Info },
  atencao: { label: "Atenção", tone: "warning", icon: AlertTriangle },
  critico: { label: "Crítico", tone: "danger", icon: AlertOctagon },
};

export function NoticeItem({ notice, compact, onArchive, actions }) {
  const Kind = KINDS[notice.kind]?.icon ?? Megaphone;
  const severity = SEVERITY[notice.severity];
  return (
    <article className={`notice${isSystem(notice) ? " system" : ""}`}>
      <span className={`notice-icon ${notice.severity}`} aria-hidden="true"><Kind size={20} /></span>
      <div style={{ minWidth: 0 }}>
        <div className="spread" style={{ alignItems: "flex-start" }}>
          <h3>{notice.title}</h3>
          {onArchive && <IconButton label="Arquivar aviso" icon={Archive} onClick={() => onArchive(notice)} />}
          {actions && <div className="row" style={{ gap: 6, flexShrink: 0 }}>{actions}</div>}
        </div>
        {!compact && notice.body && <p className="notice-body">{notice.body}</p>}
        <div className="notice-meta">
          {notice.severity !== "info" && <Badge tone={severity.tone}>{severity.label}</Badge>}
          <Badge tone={isSystem(notice) ? "info" : "neutral"} plain={!isSystem(notice)}>{KINDS[notice.kind]?.label}</Badge>
          {notice.client && <span>{notice.client}</span>}
          {notice.due_on && <span>{notice.kind === "manutencao" ? "Manutenção" : isSystem(notice) ? "Data" : "Prazo"}: <strong>{formatDate(notice.due_on)}</strong></span>}
          <span>{displayName(notice.author)} · {timeAgo(notice.created_at)}</span>
          {notice.archived_at && <span>Arquivado {timeAgo(notice.archived_at)}</span>}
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
  const admin = profile.role === "admin";
  const [kind, setKind] = useState(admin ? "manutencao" : "licitacao");
  const system = Boolean(KINDS[kind].system);
  const groups = useLoad(() => (admin ? api("/api/gestao") : Promise.resolve([])));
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
          kind, severity: form.severity, title: form.title, body: form.body, client: form.client ?? "",
          link: form.link, due_on: form.due_on || null, ...(admin && !system ? { group_id: form.group_id || null } : {}),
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
            <select className="select" value={kind} onChange={(event) => setKind(event.target.value)}>
              {admin ? (
                <>
                  <optgroup label="Comunicado do sistema (todos)">
                    {SYSTEM_KINDS.map(([key, item]) => <option key={key} value={key}>{item.label}</option>)}
                  </optgroup>
                  <optgroup label="Aviso de trabalho">
                    {WORK_KINDS.map(([key, item]) => <option key={key} value={key}>{item.label}</option>)}
                  </optgroup>
                </>
              ) : WORK_KINDS.map(([key, item]) => <option key={key} value={key}>{item.label}</option>)}
            </select>
          </Field>
          <Field label="Prioridade">
            <select className="select" name="severity" key={kind} defaultValue={kind === "manutencao" ? "atencao" : "info"}>
              {Object.entries(SEVERITY).map(([key, item]) => <option key={key} value={key}>{item.label}</option>)}
            </select>
          </Field>
          {admin && (
            <Field label="Público" hint={system ? "Comunicados do sistema vão para todos." : undefined}>
              <select className="select" name="group_id" defaultValue="" disabled={system}>
                <option value="">Todos os grupos</option>
                {(groups.data ?? []).map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}
              </select>
            </Field>
          )}
        </div>
        {system && (
          <div className="callout info">Aparece para todos os contadores e líderes no sino de notificações, no mural de avisos e no topo do painel inicial. Também segue para e-mail e outros canais de quem recebe avisos por lá.</div>
        )}
        <Field label="Título" hint="Seja direto: o que aconteceu e para quem.">
          <input className="input" name="title" required minLength={3} maxLength={140} autoFocus
            placeholder={kind === "manutencao" ? "Ex.: Sistema indisponível no sábado, das 8h às 12h" : system ? "Ex.: Nova tela de carteira com validação de CNPJ" : "Ex.: Pregão de merenda publicado em Aurora Modelo"} />
        </Field>
        <div className="form-grid">
          {!system && (
            <Field label="Cliente relacionado" hint="Opcional">
              <input className="input" name="client" list="notice-clients" maxLength={140} placeholder="Prefeitura ou entidade" />
            </Field>
          )}
          <Field label={kind === "manutencao" ? "Data da manutenção" : system ? "Data" : "Prazo"} hint={system ? "Opcional. Comunicados do sistema não entram em Próximos prazos" : "Opcional, aparece em Próximos prazos"}>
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

/** Gestão: avisos arquivados podem voltar ao mural ou ser excluídos de vez (com os alertas do sino). */
function ArchivedNotices({ onRestored }) {
  const toast = useToast();
  const list = useLoad(() => api("/api/gestao/avisos-arquivados"));
  const [items, setItems] = useState(null);
  const [busy, setBusy] = useState("");
  const [confirm, setConfirm] = useState(null);

  useEffect(() => { if (list.data) setItems(list.data); }, [list.data]);

  const change = async (operation, notice) => {
    setBusy(notice?.id ?? operation);
    try {
      const { count } = await api("/api/gestao/avisos-arquivados", {
        method: "POST", body: { operation, ...(notice ? { notice_id: notice.id } : {}) },
      });
      setItems((current) => (operation === "delete-all" ? [] : current.filter((entry) => entry.id !== notice.id)));
      if (operation === "restore") onRestored();
      toast(operation === "restore" ? "Aviso restaurado no mural."
        : operation === "delete" ? "Aviso excluído definitivamente."
        : `${count} ${count === 1 ? "aviso excluído" : "avisos excluídos"} definitivamente.`);
      setConfirm(null);
    } catch (failure) {
      toast(failure.message, "error");
    } finally {
      setBusy("");
    }
  };

  if (list.loading && !items) return <LoadingCard lines={4} />;
  if (list.error) return <Card><Empty title="Não foi possível carregar os arquivados">{list.error.message}</Empty></Card>;
  return (
    <>
      <Card flush>
        {(items ?? []).length === 0 ? (
          <Empty title="Nenhum aviso arquivado">Avisos arquivados por você, líderes ou contadores aparecem aqui para restaurar ou excluir.</Empty>
        ) : (
          <>
            <div className="spread" style={{ padding: "var(--s3) var(--s5)", borderBottom: "1px solid var(--border)" }}>
              <span className="muted">{items.length} {items.length === 1 ? "aviso arquivado" : "avisos arquivados"}. Eles não aparecem no mural nem no sino.</span>
              <Button size="sm" variant="ghost" icon={Trash2} onClick={() => setConfirm({ all: true })}>Excluir todos</Button>
            </div>
            <div className="enter">
              {items.map((item) => (
                <NoticeItem key={item.id} notice={item} actions={<>
                  <Button size="sm" icon={ArchiveRestore} loading={busy === item.id} onClick={() => change("restore", item)}>Restaurar</Button>
                  <IconButton label="Excluir definitivamente" icon={Trash2} onClick={() => setConfirm({ notice: item })} />
                </>} />
              ))}
            </div>
          </>
        )}
      </Card>
      {confirm && (
        <Dialog title={confirm.all ? "Excluir todos os arquivados?" : "Excluir aviso definitivamente?"} onClose={() => setConfirm(null)}
          footer={<>
            <Button onClick={() => setConfirm(null)}>Cancelar</Button>
            <Button variant="danger" icon={Trash2} loading={Boolean(busy)}
              onClick={() => (confirm.all ? change("delete-all") : change("delete", confirm.notice))}>Excluir para sempre</Button>
          </>}>
          <p>{confirm.all
            ? `Os ${items.length} avisos arquivados e os alertas do sino gerados por eles serão apagados do banco. Não dá para desfazer.`
            : <>“{confirm.notice.title}” e os alertas do sino gerados por ele serão apagados do banco. Não dá para desfazer.</>}</p>
        </Dialog>
      )}
    </>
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
    filter === "todos" ? true : filter === "meus" ? item.mine : filter === "critico" ? item.severity === "critico" : filter === "sistema" ? isSystem(item) : item.kind === filter
  )).sort((x, y) => activeSystem(y) - activeSystem(x)), [items, filter]);

  const canArchive = (item) => profile.role === "admin" || item.mine || (profile.role === "lider" && item.scope === profile.group);
  const archive = async (item) => {
    try {
      await api(`/api/avisos/${item.id}`, { method: "DELETE" });
      setItems((current) => current.filter((entry) => entry.id !== item.id));
      toast(profile.role === "admin" ? "Aviso arquivado. Ele fica na aba Arquivados." : "Aviso arquivado.");
    } catch (failure) {
      toast(failure.message, "error");
    }
  };

  const filters = [["todos", "Todos"], ["sistema", "Sistema"], ["licitacao", "Licitações"], ["prazo", "Prazos"], ["servico", "Serviços"], ["critico", "Críticos"], ["meus", "Publicados por mim"],
    ...(profile.role === "admin" ? [["arquivados", "Arquivados"]] : [])];

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <p className="overline">{profile.role === "admin" ? "Todos os grupos" : profile.group}</p>
          <h1>Avisos</h1>
          <p>Comunicados do sistema (manutenções, novidades e atualizações), novas licitações dos clientes, prazos e instabilidades de serviços. Tudo num só mural.</p>
        </div>
        <Button variant="primary" icon={Plus} onClick={() => setCreating(true)}>Publicar aviso</Button>
      </header>

      <div className="segmented" role="group" aria-label="Filtrar avisos">
        {filters.map(([key, label]) => (
          <button key={key} type="button" aria-pressed={filter === key} onClick={() => setFilter(key)}>{label}</button>
        ))}
      </div>

      {filter === "arquivados" ? <ArchivedNotices onRestored={list.reload} /> : list.loading && !items ? <LoadingCard lines={6} /> : list.error ? (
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
