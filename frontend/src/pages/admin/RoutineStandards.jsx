// Gestão > Procedimentos padrão: propostas dos líderes para virar padrão de todos os grupos e os padrões vigentes.
import { useState } from "react";
import { Check, Undo2, X } from "lucide-react";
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

export default function RoutineStandards() {
  const data = useLoad(() => api("/api/gestao/rotinas"));
  const [reviewing, setReviewing] = useState(null);
  const items = data.data ?? [];
  const pending = items.filter((item) => item.proposal === "pendente");
  const standards = items.filter((item) => item.scope === "padrao");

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
          <Card flush title={`Propostas aguardando${pending.length ? ` (${pending.length})` : ""}`} description="Leia, aprove ou devolva com um recado.">
            {pending.length ? <ul className="list">{pending.map(row)}</ul> : <Empty title="Nenhuma proposta pendente">Quando um líder propuser um item do grupo como padrão, ele aparece aqui.</Empty>}
          </Card>
          <Card flush title={`Em vigor (${standards.length})`} description="Visíveis para todos os grupos.">
            {standards.length ? <ul className="list">{standards.map(row)}</ul> : <Empty title="Nenhum procedimento padrão" />}
          </Card>
        </>
      )}
      {reviewing && <Review item={reviewing} onClose={() => setReviewing(null)} onDone={() => { setReviewing(null); data.reload(); }} />}
    </div>
  );
}
