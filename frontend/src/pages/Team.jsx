import { useMemo, useState } from "react";
import { Building2, Inbox, Landmark, NotebookPen, Search, Users } from "lucide-react";
import { api } from "../api.js";
import { useProfile } from "../App.jsx";
import { Badge, Card, Empty, LoadingCard, Metric, displayName, formatCnpj, initials, number, useLoad } from "../components/ui.jsx";

export default function Team() {
  const profile = useProfile();
  const report = useLoad(() => api("/api/perfil/equipe/relatorio"));
  const [query, setQuery] = useState("");
  const members = report.data?.members ?? [];
  const term = query.trim().toLowerCase();
  const visible = useMemo(() => members.filter((member) => !term || member.name.toLowerCase().includes(term)
    || member.clients.some((client) => [client.city, client.entity].some((value) => value?.toLowerCase().includes(term)))), [members, term]);
  const sum = (key) => members.reduce((total, member) => total + member[key], 0);

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <p className="overline">{profile.group}</p>
          <h1>Minha equipe</h1>
          <p>Todas as carteiras do grupo em um lugar. Use a busca para descobrir quem atende cada prefeitura ou entidade.</p>
        </div>
      </header>

      <div className="grid enter" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))" }}>
        <Metric icon={Users} label="Pessoas ativas" value={number.format(members.length)} />
        <Metric icon={Landmark} tone="info" label="Municípios atribuídos" value={number.format(sum("municipalities"))} />
        <Metric icon={NotebookPen} tone="success" label="Clientes com anotações" value={number.format(sum("notes"))} />
        <Metric icon={Inbox} tone="gold" label="Solicitações sem resposta" value={number.format(sum("requests_pending"))} />
      </div>

      <div className="input-icon" style={{ maxWidth: 420 }}>
        <Search size={18} aria-hidden="true" />
        <input className="input" type="search" placeholder="Buscar pessoa, município ou entidade" value={query} onChange={(event) => setQuery(event.target.value)} aria-label="Buscar na equipe" />
      </div>

      {report.loading ? <div className="grid grid-auto"><LoadingCard /><LoadingCard /><LoadingCard /></div> : report.error ? (
        <Card><Empty title="Não foi possível carregar a equipe">{report.error.message}</Empty></Card>
      ) : visible.length === 0 ? (
        <Card><Empty title={members.length ? "Ninguém corresponde à busca" : "Equipe sem pessoas ativas"}>A administração geral cadastra as pessoas e define a liderança do grupo.</Empty></Card>
      ) : (
        <div className="grid grid-auto enter">
          {visible.map((member) => (
            <article key={member.username} className="card client-card">
              <header>
                <span className="avatar plum" aria-hidden="true">{initials(member.name)}</span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <h3>{displayName(member.name)}</h3>
                  <div className="row" style={{ gap: 8, marginTop: 4 }}>
                    <Badge tone={member.lead ? "lider" : "contador"}>{member.lead ? "Líder" : "Contador"}</Badge>
                    {member.username === undefined ? null : <span className="subtle mono">{member.username}</span>}
                  </div>
                </div>
              </header>
              <div className="row subtle" style={{ fontSize: 13, gap: 16 }}>
                <span><strong className="num" style={{ color: "var(--text)" }}>{member.municipalities}</strong> municípios</span>
                <span><strong className="num" style={{ color: "var(--text)" }}>{member.entities}</strong> entidades</span>
                {member.requests_pending > 0 && <Badge tone="warning">{member.requests_pending} pendentes</Badge>}
              </div>
              {member.clients.length === 0 ? <p className="subtle" style={{ fontSize: 14 }}>Sem carteira atribuída.</p> : (
                <ul className="entity-list">
                  {member.clients.map((client) => (
                    <li key={client.ibge + (client.cnpj ?? "")}>
                      {client.cnpj ? <Building2 size={18} aria-hidden="true" className="subtle" /> : <Landmark size={18} aria-hidden="true" className="subtle" />}
                      <div>
                        <strong>{client.entity ?? client.city}</strong>
                        <span className="subtle">{client.cnpj ? `${client.city} · ${formatCnpj(client.cnpj)}` : "Município inteiro"}</span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
