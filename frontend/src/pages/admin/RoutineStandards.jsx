// Gestão > Procedimentos padrão: propostas dos líderes para virar padrão de todos os grupos e os padrões vigentes.
import { useEffect, useMemo, useState } from "react";
import { Check, Search, Undo2, X } from "lucide-react";
import { api } from "../../api.js";
import { Badge, Button, Card, Dialog, Empty, Field, LoadingCard, timeAgo, useLoad, useToast } from "../../components/ui.jsx";
import { CATEGORY, KIND, RoutineContent } from "../Routines.jsx";

function Review({ item, onClose, onDone }) {
  const toast = useToast();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState("");
  const pending = item.proposal === "pendente";

  const decide = async (decision) => {
    if (decision === "recusar" && !note.trim()) { toast("Explique ao líder por que a proposta não foi aprovada.", "error"); return; }
    if (decision === "retirar" && !confirm(`Retirar "${item.title}" dos procedimentos padrão?`)) return;
    setBusy(decision);
    try {
      await api(`/api/gestao/rotinas/${item.id}`, { method: "POST", body: { decision, note } });
      toast({ aprovar: "Aprovado: agora é procedimento padrão de todos os grupos.", recusar: "Proposta devolvida ao líder.", retirar: "Retirado dos procedimentos padrão." }[decision]);
      window.dispatchEvent(new Event("naap-rotinas"));
      onDone();
    } catch (failure) {
      toast(failure.message, "error");
      setBusy("");
    }
  };

  return (
    <Dialog
      drawer
      title={pending ? "Proposta de procedimento padrão" : "Procedimento padrão"}
      onClose={onClose}
      footer={pending ? (
        <>
          <Button icon={X} loading={busy === "recusar"} disabled={!!busy} onClick={() => decide("recusar")}>Não aprovar</Button>
          <Button variant="primary" icon={Check} loading={busy === "aprovar"} disabled={!!busy} onClick={() => decide("aprovar")}>Aprovar como padrão</Button>
        </>
      ) : <Button icon={Undo2} loading={busy === "retirar"} onClick={() => decide("retirar")}>Retirar do padrão</Button>}
    >
      <div className="stack">
        <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
          <Badge tone="neutral" plain>{KIND[item.kind].label}</Badge>
          <Badge tone="neutral" plain>{CATEGORY[item.category]}</Badge>
        </div>
        <h3 className="rt-title">{item.title}</h3>
        <RoutineContent item={item} />
        <Field label={pending ? "Recado ao líder" : "Recado ao autor"} hint={pending ? "Obrigatório para não aprovar. Chega no sino de quem propôs." : "Opcional. Chega no sino de quem criou."}>
          <textarea className="textarea" rows={3} value={note} onChange={(event) => setNote(event.target.value)} maxLength={1000} />
        </Field>
        {!item.group && !pending && <p className="subtle" style={{ fontSize: 13 }}>Modelo que acompanha o sistema: ao retirar, ele é arquivado.</p>}
      </div>
    </Dialog>
  );
}

const PAGE = 15;
const ORIGIN_SEED = "__modelo";

export default function RoutineStandards() {
  const data = useLoad(() => api("/api/gestao/rotinas"));
  const [reviewing, setReviewing] = useState(null);
  const [tab, setTab] = useState(null);
  const [search, setSearch] = useState("");
  const [kind, setKind] = useState("");
  const [category, setCategory] = useState("");
  const [origin, setOrigin] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const items = data.data ?? [];
  const pending = items.filter((item) => item.proposal === "pendente");
  const standards = items.filter((item) => item.scope === "padrao");
  // Abre em Propostas quando há algo para aprovar; senão em Em vigor.
  const current = tab ?? (pending.length ? "propostas" : "vigor");
  const source = current === "propostas" ? pending : standards;
  const groups = useMemo(() => [...new Set(items.map((item) => item.group).filter(Boolean))].sort((a, b) => a.localeCompare(b, "pt-BR")), [items]);

  const filtered = useMemo(() => {
    const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return source.filter((item) => (!kind || item.kind === kind) && (!category || item.category === category)
      && (!origin || (origin === ORIGIN_SEED ? !item.group : item.group === origin))
      && words.every((word) => `${item.title} ${item.summary} ${item.reference} ${item.author} ${item.group ?? ""}`.toLowerCase().includes(word)))
      .sort((a, b) => (current === "propostas" ? 0 : a.title.localeCompare(b.title, "pt-BR", { numeric: true })));
  }, [current, source, search, kind, category, origin]);
  useEffect(() => { setLimit(PAGE); }, [current, search, kind, category, origin]);
  const filtering = search || kind || category || origin;
  const clear = () => { setSearch(""); setKind(""); setCategory(""); setOrigin(""); };

  const row = (item) => {
    const Icon = KIND[item.kind].icon;
    return (
      <li key={item.id}>
        <button type="button" className="list-item" onClick={() => setReviewing(item)}>
          <span className="metric-icon" aria-hidden="true"><Icon size={18} /></span>
          <div className="grow">
            <strong>{item.title}</strong>
            <div className="meta">
              {KIND[item.kind].label} · {CATEGORY[item.category]} · {item.author}{item.group ? ` · ${item.group}` : ""}
              {item.proposal === "pendente" && item.proposed_at ? ` · proposto ${timeAgo(item.proposed_at)}` : ""}
            </div>
          </div>
        </button>
      </li>
    );
  };

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <p className="overline">Gestão</p>
          <h1>Procedimentos padrão</h1>
          <p>Checklists, POPs e dúvidas frequentes que os líderes propõem para todos os grupos. O que você aprova aparece na biblioteca de todos os contadores.</p>
        </div>
      </header>
      {data.loading && !data.data ? <LoadingCard lines={5} /> : data.error ? <Card><Empty title="Não foi possível carregar">{data.error.message}</Empty></Card> : (
        <>
          <div className="segmented" role="group" aria-label="Lista">
            <button type="button" aria-pressed={current === "propostas"} onClick={() => setTab("propostas")}>Propostas aguardando ({pending.length})</button>
            <button type="button" aria-pressed={current === "vigor"} onClick={() => setTab("vigor")}>Em vigor ({standards.length})</button>
          </div>
          <div className="rt-toolbar">
            <label className="input-icon grow" style={{ flex: 1 }}>
              <Search size={18} aria-hidden="true" />
              <input className="input" type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar título, autor, grupo ou norma" aria-label="Buscar" />
            </label>
            <select className="select" style={{ width: "auto" }} value={category} onChange={(event) => setCategory(event.target.value)} aria-label="Assunto">
              <option value="">Todos os assuntos</option>
              {Object.entries(CATEGORY).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
            <select className="select" style={{ width: "auto" }} value={origin} onChange={(event) => setOrigin(event.target.value)} aria-label="Origem">
              <option value="">Todas as origens</option>
              <option value={ORIGIN_SEED}>Modelos iniciais do sistema</option>
              {groups.map((group) => <option key={group} value={group}>{group}</option>)}
            </select>
          </div>
          <div className="row" style={{ flexWrap: "wrap", gap: 8, justifyContent: "space-between" }}>
            <div className="chips" role="group" aria-label="Tipo">
              <button type="button" className="chip" aria-pressed={!kind} onClick={() => setKind("")}>Todos</button>
              {Object.entries(KIND).map(([key, value]) => (
                <button key={key} type="button" className="chip" aria-pressed={kind === key} onClick={() => setKind(kind === key ? "" : key)}>
                  {value.label} ({source.filter((item) => item.kind === key).length})
                </button>
              ))}
            </div>
            {filtering && <Button size="sm" variant="ghost" icon={X} onClick={clear}>Limpar filtros</Button>}
          </div>
          <Card flush
            title={current === "propostas" ? "Propostas aguardando" : "Em vigor"}
            description={`${filtered.length === source.length ? `${source.length} itens` : `${filtered.length} de ${source.length} itens`}. ${current === "propostas" ? "Leia, aprove ou devolva com um recado." : "Visíveis para todos os grupos."}`}>
            {filtered.length ? (
              <>
                <ul className="list">{filtered.slice(0, limit).map(row)}</ul>
                {filtered.length > limit && (
                  <div className="row" style={{ justifyContent: "center", padding: 16 }}>
                    <Button size="sm" onClick={() => setLimit(limit + PAGE)}>Mostrar mais {Math.min(PAGE, filtered.length - limit)} de {filtered.length - limit}</Button>
                  </div>
                )}
              </>
            ) : source.length ? (
              <Empty title="Nada encontrado" action={<Button size="sm" onClick={clear}>Limpar filtros</Button>}>Nenhum item com esses filtros.</Empty>
            ) : current === "propostas" ? (
              <Empty title="Nenhuma proposta pendente">Quando um líder propuser um item do grupo como padrão, ele aparece aqui.</Empty>
            ) : <Empty title="Nenhum procedimento padrão" />}
          </Card>
        </>
      )}
      {reviewing && <Review item={reviewing} onClose={() => setReviewing(null)} onDone={() => { setReviewing(null); data.reload(); }} />}
    </div>
  );
}
