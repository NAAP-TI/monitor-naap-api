// Consumo de IA: tokens e custo estimado por pessoa, com limite mensal ajustável (só administração geral).
import { useState } from "react";
import { Coins, Cpu, FileSpreadsheet, Gauge, Pencil, Zap } from "lucide-react";
import { api } from "../../api.js";
import {
  Badge, Button, Callout, Card, Dialog, Empty, Field, LoadingCard, Metric, formatDateTime, number, useLoad, useToast,
} from "../../components/ui.jsx";

const BASE = "/api/gestao/ia";
const TOOLS = { "analise-balancos": "Análise de balanços", rotinas: "Perguntas em Rotinas e POPs" };
const usd = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const decimal = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 });

function tokens(value) {
  if (value >= 1_000_000) return `${decimal.format(value / 1_000_000)} mi`;
  if (value >= 1_000) return `${decimal.format(value / 1_000)} mil`;
  return number.format(value);
}

function monthLabel(month) {
  const [year, index] = month.split("-").map(Number);
  const text = new Date(year, index - 1, 1).toLocaleDateString("pt-BR", { month: "long", year: "numeric" });
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function recentMonths() {
  const now = new Date();
  return Array.from({ length: 6 }, (_, back) => {
    const date = new Date(now.getFullYear(), now.getMonth() - back, 1);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
  });
}

// Limites são digitados em milhões de tokens (ex.: 2,5) e guardados em tokens.
function parseMillions(text) {
  const value = Number(String(text).trim().replace(/\./g, "").replace(",", "."));
  if (!Number.isFinite(value) || value < 0 || value > 1000) return null;
  return Math.round(value * 1_000_000);
}

function millions(value) {
  return decimal.format(value / 1_000_000);
}

function Meter({ used, limit }) {
  const share = limit > 0 ? Math.min(100, (used / limit) * 100) : 100;
  const tone = used >= limit ? "danger" : share >= 80 ? "warning" : "ok";
  return (
    <div className="ai-usage compact" data-tone={tone}>
      <div className="ai-usage-text">
        <strong>{tokens(used)} <span className="subtle">de {tokens(limit)}</span></strong>
        <span className="subtle">{limit > 0 ? `${decimal.format((used / limit) * 100)}%` : "bloqueado"}</span>
      </div>
      <div className="ai-meter" aria-hidden="true"><span style={{ width: `${share}%` }} /></div>
    </div>
  );
}

export default function AiUsage() {
  const toast = useToast();
  const [month, setMonth] = useState(recentMonths()[0]);
  const data = useLoad(() => api(`${BASE}?${new URLSearchParams({ mes: month })}`), [month]);
  const [editing, setEditing] = useState(null);

  const head = (
    <header className="page-head">
      <div>
        <p className="overline">Administração</p>
        <h1>Consumo de IA</h1>
        <p>Tokens usados nas ferramentas com inteligência artificial, por pessoa, e o limite mensal de cada uma. O limite renova
          no dia 1º de cada mês (horário de Brasília).</p>
      </div>
      <Field label="Mês" className="ai-month">
        <select className="select" value={month} onChange={(event) => setMonth(event.target.value)}>
          {recentMonths().map((item) => <option key={item} value={item}>{monthLabel(item)}</option>)}
        </select>
      </Field>
    </header>
  );

  if (data.loading && !data.data) return <div className="page">{head}<LoadingCard lines={6} /></div>;
  if (data.error) return <div className="page">{head}<Card><Empty title="Não foi possível carregar o consumo">{data.error.message}</Empty></Card></div>;
  const view = data.data;
  const { totals } = view;
  const blocked = view.people.filter((person) => person.used >= person.limit && person.limit >= 0 && view.current);
  const cacheShare = totals.tokens ? Math.round((totals.cache_read / totals.tokens) * 100) : 0;

  return (
    <div className="page">
      {head}
      <div className="metrics balance-metrics">
        <Metric icon={Cpu} label="Tokens no mês" value={tokens(totals.tokens)} hint={`${number.format(totals.calls)} chamadas à IA`} />
        <Metric icon={Coins} tone="warning" label="Custo estimado" value={usd.format(Number(totals.cost_usd))} hint="Preço público da API, em dólar" />
        <Metric icon={FileSpreadsheet} label="Análises" value={number.format(totals.analyses)} hint={`${number.format(totals.people)} ${totals.people === 1 ? "pessoa" : "pessoas"}`} />
        <Metric icon={Zap} tone="success" label="Lido do cache" value={`${cacheShare}%`} hint="Documentos reaproveitados custam cerca de 5%" />
      </div>

      {view.current && blocked.length > 0 && (
        <Callout tone="warning">
          {blocked.length === 1 ? `${blocked[0].name} atingiu` : `${blocked.length} pessoas atingiram`} o limite deste mês e
          não consegue{blocked.length === 1 ? "" : "m"} enviar novas análises. Aumente o limite abaixo, se fizer sentido.
        </Callout>
      )}

      <div className="grid ai-side">
        <DefaultLimitCard value={view.default_limit} onSaved={() => { data.reload(); toast("Limite padrão atualizado."); }} />
        <Card title="Últimos meses" action={<Gauge size={20} className="subtle" aria-hidden="true" />}>
          {view.history.length === 0 ? <p className="subtle">Ainda sem consumo registrado.</p> : (
            <ul className="ai-history">
              {view.history.map((item) => (
                <li key={item.month}>
                  <span>{monthLabel(item.month)}</span>
                  <strong>{tokens(item.tokens)}</strong>
                  <span className="subtle">{usd.format(Number(item.cost_usd))}</span>
                </li>
              ))}
            </ul>
          )}
          {view.by_tool.length > 1 && (
            <p className="subtle">{view.by_tool.map((item) => `${TOOLS[item.tool] ?? item.tool}: ${tokens(item.tokens)}`).join(" · ")}</p>
          )}
        </Card>
        <Callout tone="info">
          O custo é uma estimativa pelo preço público da API (Claude Opus 5.5: US$ 4 por milhão de tokens de entrada e US$ 20
          por milhão de saída). A fatura oficial fica no painel da Anthropic.
        </Callout>
      </div>

      <Card flush title={`Consumo por pessoa · ${monthLabel(view.month)}`}
        description={view.current ? "Ajuste o limite de quem precisa de mais (ou menos) uso." : "Mês encerrado: os limites mostrados são os atuais."}>
        {view.people.length === 0 ? <Empty title="Nenhuma pessoa cadastrada">Contadores e líderes aparecem aqui.</Empty> : (
          <div className="table-wrap">
            <table className="table responsive">
              <thead>
                <tr><th>Pessoa</th><th>Uso no mês</th><th className="r">Custo</th><th className="r">Análises</th><th>Limite</th><th className="r" aria-label="Ações" /></tr>
              </thead>
              <tbody>
                {view.people.map((person) => (
                  <tr key={person.username}>
                    <td className="primary-cell">
                      <strong>{person.name}</strong>
                      <div className="meta subtle">
                        {person.group}{person.lead && " · líder"}
                        {person.last_used_at && ` · último uso ${formatDateTime(person.last_used_at)}`}
                      </div>
                    </td>
                    <td data-label="Uso no mês" className="ai-usage-cell"><Meter used={person.used} limit={person.limit} /></td>
                    <td data-label="Custo" className="r">{usd.format(Number(person.cost_usd))}</td>
                    <td data-label="Análises" className="r">{number.format(person.analyses)}</td>
                    <td data-label="Limite">
                      <span>{tokens(person.limit)} {person.custom_limit ? <Badge tone="info">próprio</Badge> : <Badge>padrão</Badge>}</span>
                    </td>
                    <td data-label="Ações" className="r">
                      <Button size="sm" variant="ghost" icon={Pencil} onClick={() => setEditing(person)}>Ajustar</Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {editing && (
        <PersonLimitDialog person={editing} defaultLimit={view.default_limit} onClose={() => setEditing(null)}
          onDone={(message) => { setEditing(null); data.reload(); toast(message); }} />
      )}
    </div>
  );
}

function DefaultLimitCard({ value, onSaved }) {
  const toast = useToast();
  const [text, setText] = useState(millions(value));
  const [busy, setBusy] = useState(false);
  const parsed = parseMillions(text);

  const save = async (event) => {
    event.preventDefault();
    if (parsed === null) return;
    setBusy(true);
    try {
      await api(`${BASE}/limite`, { method: "PUT", body: { limit: parsed } });
      onSaved();
    } catch (failure) {
      toast(failure.message, "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title="Limite padrão" description="Vale para todos que não têm limite próprio.">
      <form className="stack" onSubmit={save}>
        <Field label="Milhões de tokens por pessoa, por mês" error={parsed === null ? "Informe um número de 0 a 1.000." : undefined}
          hint={parsed ? `Cerca de ${Math.max(1, Math.round(parsed / 600_000))} análises de tamanho médio.` : parsed === 0 ? "Zero bloqueia o uso da IA para todos sem limite próprio." : undefined}>
          <input className="input" inputMode="decimal" value={text} onChange={(event) => setText(event.target.value)} />
        </Field>
        <div><Button variant="primary" size="sm" type="submit" loading={busy} disabled={parsed === null || parsed === value}>Salvar limite padrão</Button></div>
      </form>
    </Card>
  );
}

function PersonLimitDialog({ person, defaultLimit, onClose, onDone }) {
  const [custom, setCustom] = useState(person.custom_limit);
  const [text, setText] = useState(millions(person.limit));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const parsed = parseMillions(text);

  const submit = async (event) => {
    event.preventDefault();
    if (custom && parsed === null) return;
    setBusy(true);
    setError("");
    try {
      await api(`${BASE}/pessoas/${encodeURIComponent(person.username)}`, { method: "PUT", body: { limit: custom ? parsed : null } });
      onDone(custom ? `Limite de ${person.name}: ${tokens(parsed)} de tokens por mês.` : `${person.name} voltou ao limite padrão.`);
    } catch (failure) {
      setError(failure.message);
      setBusy(false);
    }
  };

  const quick = (factor) => setText(millions(Math.round(Math.max(person.limit, 100_000) * factor)));

  return (
    <Dialog title={`Limite de ${person.name}`} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" type="submit" form="ai-limit-form" loading={busy}>Salvar</Button></>}>
      <form id="ai-limit-form" className="stack" onSubmit={submit}>
        {error && <div className="callout danger" role="alert">{error}</div>}
        <p>Usou <strong>{tokens(person.used)}</strong> de tokens neste mês ({usd.format(Number(person.cost_usd))}).</p>
        <div className="segmented" role="radiogroup" aria-label="Tipo de limite">
          <button type="button" role="radio" aria-checked={!custom} onClick={() => setCustom(false)}>Usar o padrão ({tokens(defaultLimit)})</button>
          <button type="button" role="radio" aria-checked={custom} onClick={() => setCustom(true)}>Limite próprio</button>
        </div>
        {custom && (
          <>
            <Field label="Milhões de tokens por mês" error={parsed === null ? "Informe um número de 0 a 1.000." : undefined}
              hint={parsed === 0 ? "Zero bloqueia o uso da IA para esta pessoa." : parsed !== null && parsed <= person.used ? "Abaixo do que já usou: novas análises ficam bloqueadas até o mês virar." : undefined}>
              <input className="input" inputMode="decimal" value={text} autoFocus onChange={(event) => setText(event.target.value)} />
            </Field>
            <div className="row">
              <Button size="sm" type="button" onClick={() => quick(0.5)}>Diminuir pela metade</Button>
              <Button size="sm" type="button" onClick={() => quick(1.5)}>Aumentar 50%</Button>
              <Button size="sm" type="button" onClick={() => quick(2)}>Dobrar</Button>
            </div>
          </>
        )}
      </form>
    </Dialog>
  );
}
