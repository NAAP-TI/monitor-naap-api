// Central técnica: a página inicial do administrador geral (TI). Mostra só o que está gravado no banco e o estado
// do processo da API (GET /api/gestao/sistema, migração 0038). Sem registro, a tela diz que não há registro.
import { useEffect, useRef, useState } from "react";
import {
  Activity, ArrowRight, Bot, CheckCircle2, Clock3, Cpu, Database, DatabaseBackup, FileSpreadsheet, KeyRound, Landmark, Mail,
  RefreshCw, ScrollText, Send, Server, ShieldAlert, TerminalSquare, Users, XCircle,
} from "lucide-react";
import { api } from "../../api.js";
import { useProfile } from "../../App.jsx";
import { Link, useRouter } from "../../router.jsx";
import { Badge, Button, Card, Empty, LoadingCard, Metric, displayName, formatDateTime, number, timeAgo, useLoad } from "../../components/ui.jsx";

const MINUTE = 60000;
const HOUR = 60 * MINUTE;
const greeting = () => {
  const hour = new Date().getHours();
  return hour < 12 ? "Bom dia" : hour < 18 ? "Boa tarde" : "Boa noite";
};
const longDate = () => new Intl.DateTimeFormat("pt-BR", { weekday: "long", day: "numeric", month: "long" }).format(new Date());
const age = (value) => (value ? Date.now() - new Date(value).getTime() : Infinity);
const newer = (a, b) => Boolean(a) && (!b || new Date(a) > new Date(b));

export function bytes(value) {
  if (value == null) return "—";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let size = Number(value);
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) { size /= 1024; unit += 1; }
  return `${size.toLocaleString("pt-BR", { maximumFractionDigits: unit ? 1 : 0 })} ${units[unit]}`;
}

function duration(ms) {
  if (ms == null) return "—";
  if (ms < 1000) return `${ms} ms`;
  const seconds = ms / 1000;
  return seconds < 90 ? `${seconds.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} s` : `${Math.round(seconds / 60)} min`;
}

const STATE = {
  ok: { label: "Em dia", tone: "success" },
  atencao: { label: "Atenção", tone: "warning" },
  falha: { label: "Falha", tone: "danger" },
  sem: { label: "Sem registro", tone: "neutral" },
  off: { label: "Desligado", tone: "neutral" },
};

/** Estado de uma rotina pela última execução: falha mais nova que o último sucesso, atraso ou em dia. */
function jobState({ enabled = true, lastOk, lastError, staleAfter }) {
  if (!enabled) return "off";
  if (newer(lastError, lastOk)) return "falha";
  if (!lastOk) return "sem";
  return age(lastOk) > staleAfter ? "atencao" : "ok";
}

function StatusDot({ state }) {
  return <span className={`status-dot ${state}`} role="img" aria-label={STATE[state].label} />;
}

function routines(data) {
  const { runtime, jobs, balance_queue: queue } = data;
  const internal = jobs.internal ?? {};
  const pncp = internal["pncp-coleta"] ?? {};
  const delivery = internal["notificacoes-envio"] ?? {};
  const backup = internal["backup-agendado"] ?? {};
  const cauc = jobs.fiscal?.cauc ?? {};
  const siconfi = jobs.fiscal?.siconfi ?? {};
  const pncpEvery = runtime.intervals.pncp_minutes * MINUTE;
  return [
    {
      key: "pncp", icon: Landmark, name: "Coleta do PNCP", every: `a cada ${runtime.intervals.pncp_minutes} min`,
      state: runtime.running.pncp ? "ok" : jobState({ enabled: runtime.loops.pncp, lastOk: pncp.last_ok_at, lastError: pncp.last_error_at, staleAfter: 3 * pncpEvery }),
      running: runtime.running.pncp, lastOk: pncp.last_ok_at, error: newer(pncp.last_error_at, pncp.last_ok_at) ? pncp.last_error : null,
      took: pncp.last_duration_ms, detail: pncp.last_ok_at ? `${number.format(pncp.detail?.targets ?? 0)} alvos · ${number.format(pncp.detail?.alerts ?? 0)} alertas novos` : null,
    },
    {
      key: "delivery", icon: Send, name: "Envio de notificações", every: `a cada ${runtime.intervals.notifications_seconds} s`,
      state: jobState({ enabled: runtime.loops.notifications, lastOk: delivery.last_ok_at, lastError: delivery.last_error_at, staleAfter: 5 * MINUTE }),
      lastOk: delivery.last_ok_at, error: newer(delivery.last_error_at, delivery.last_ok_at) ? delivery.last_error : null,
      took: delivery.last_duration_ms, detail: delivery.last_ok_at ? `${number.format(delivery.runs_ok)} ciclos · ${number.format(delivery.runs_failed)} com erro` : null,
    },
    {
      key: "backup", icon: DatabaseBackup, name: "Agendador de backup", every: "confere a cada 10 min",
      state: jobState({ enabled: runtime.loops.backup, lastOk: backup.last_ok_at, lastError: backup.last_error_at, staleAfter: 30 * MINUTE }),
      lastOk: backup.last_ok_at, error: newer(backup.last_error_at, backup.last_ok_at) ? backup.last_error : null,
      took: backup.last_duration_ms, detail: backup.detail?.created ? "Criou um backup na última verificação" : null,
    },
    {
      key: "cauc", icon: ShieldAlert, name: "CAUC (Tesouro)", every: `confere a cada ${runtime.intervals.fiscal_hours} h`,
      state: runtime.running.fiscal ? "ok" : jobState({ enabled: runtime.loops.fiscal, lastOk: cauc.last_ok_at, lastError: cauc.last_error_at, staleAfter: 26 * HOUR }),
      running: runtime.running.fiscal, lastOk: cauc.last_ok_at, error: newer(cauc.last_error_at, cauc.last_ok_at) ? cauc.last_error : null,
      detail: cauc.searched_on ? `Relatório de ${new Date(cauc.searched_on + "T12:00:00").toLocaleDateString("pt-BR")}` : null,
    },
    {
      key: "siconfi", icon: FileSpreadsheet, name: "Siconfi (extrato de entregas)", every: "junto com o CAUC",
      state: jobState({ enabled: runtime.loops.fiscal, lastOk: siconfi.last_ok_at, lastError: siconfi.last_error_at, staleAfter: 26 * HOUR }),
      lastOk: siconfi.last_ok_at, error: newer(siconfi.last_error_at, siconfi.last_ok_at) ? siconfi.last_error : null,
    },
    {
      key: "balance", icon: Bot, name: "Fila da análise de balanços", every: "contínua, 2 workers",
      state: !runtime.loops.balance ? "off" : queue.queued && age(queue.oldest_queued_at) > 15 * MINUTE ? "atencao" : "ok",
      lastOk: null, error: null,
      detail: `${number.format(queue.queued)} na fila · ${number.format(queue.processing)} processando · ${number.format(queue.done_7d)} concluídas e ${number.format(queue.failed_7d)} com falha em 7 dias`,
    },
  ];
}

/** Pontos de atenção derivados só do que está registrado. */
function findings(data, jobs) {
  const list = [];
  const { runtime, backups, logins, notifications, database, accounts } = data;
  for (const job of jobs) {
    if (job.state === "falha") list.push({ tone: "danger", title: `${job.name}: última execução falhou`, text: job.error ?? "Sem detalhe do erro." });
    if (job.state === "atencao") list.push({ tone: "warning", title: `${job.name}: atrasada`, text: job.lastOk ? `Último sucesso ${timeAgo(job.lastOk)}.` : "Fila parada há mais de 15 minutos." });
  }
  if (!backups.setting?.enabled) list.push({ tone: "warning", title: "Backup automático desligado", text: "Ligue em Backup e restauração para ter uma cópia por dia." });
  if (!backups.last_download_free) list.push({ tone: "warning", title: "Nenhum backup gerado ainda", text: "Gere um backup e baixe o arquivo para guardar fora do servidor." });
  else if (age(backups.last_download_free) > 26 * HOUR) list.push({ tone: "warning", title: "Último backup tem mais de um dia", text: `Gerado ${timeAgo(backups.last_download_free)}.` });
  const blocked = logins.last_24h?.bloqueado ?? 0;
  const wrong = logins.last_24h?.senha_incorreta ?? 0;
  if (blocked) list.push({ tone: "warning", title: `${number.format(blocked)} ${blocked === 1 ? "bloqueio" : "bloqueios"} por excesso de tentativas em 24 h`, text: "Confira em Logs técnicos > Acessos de quem e de onde vieram." });
  else if (wrong >= 10) list.push({ tone: "warning", title: `${number.format(wrong)} senhas incorretas em 24 h`, text: "Volume acima do normal. Veja os usuários em Logs técnicos." });
  if (notifications.queue?.pending && age(notifications.queue.oldest_at) > 10 * MINUTE) list.push({ tone: "warning", title: `${number.format(notifications.queue.pending)} notificações esperando envio`, text: `A mais antiga aguarda desde ${formatDateTime(notifications.queue.oldest_at)}.` });
  const failedChannels = Object.entries(notifications.last_7d ?? {}).filter(([, counts]) => counts.failed > 0);
  for (const [channel, counts] of failedChannels) list.push({ tone: "warning", title: `${CHANNEL[channel] ?? channel}: ${number.format(counts.failed)} envios falharam em 7 dias`, text: "Veja o motivo em Logs técnicos > Envios." });
  if (database.connections / database.max_connections > 0.8) list.push({ tone: "warning", title: "Conexões do banco perto do limite", text: `${database.connections} de ${database.max_connections}.` });
  if (runtime.access.tunnel && !runtime.access.zero_trust) list.push({ tone: "warning", title: "Túnel sem Cloudflare Access", text: "A Gestão fica só por SSH até o Access ser configurado (NAAP_ACCESS_TEAM_DOMAIN e NAAP_ACCESS_AUD)." });
  if (!Object.values(runtime.channels).some(Boolean)) list.push({ tone: "info", title: "Nenhum canal externo configurado", text: "Sem e-mail, Telegram, Slack ou WhatsApp no servidor: os alertas ficam só no sino." });
  if (!runtime.ai.configured) list.push({ tone: "info", title: "Chave da IA ausente", text: "A análise de balanços com IA fica indisponível até o arquivo anthropic_api_key existir." });
  if (accounts.pending_password) list.push({ tone: "info", title: `${number.format(accounts.pending_password)} ${accounts.pending_password === 1 ? "conta ainda usa" : "contas ainda usam"} senha provisória`, text: "A pessoa troca a senha no primeiro acesso." });
  return list;
}

const CHANNEL = { email: "E-mail", telegram: "Telegram", slack: "Slack", whatsapp: "WhatsApp" };

function LoginChart({ days }) {
  const max = Math.max(1, ...days.map((day) => day.sucesso + day.falha));
  const label = (day) => new Date(day.day + "T12:00:00").toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" });
  return (
    <figure className="login-chart">
      <div className="chart-legend" aria-hidden="true">
        <span><i className="swatch ok" /> Entradas</span>
        <span><i className="swatch fail" /> Falhas e bloqueios</span>
      </div>
      <ol className="login-bars" aria-label="Entradas por dia nos últimos 14 dias">
        {days.map((day) => (
          <li key={day.day} title={`${label(day)}: ${day.sucesso} ${day.sucesso === 1 ? "entrada" : "entradas"}, ${day.falha} ${day.falha === 1 ? "falha" : "falhas"}`}
            aria-label={`${label(day)}: ${day.sucesso} entradas, ${day.falha} falhas`}>
            <span className="bar-col" style={{ height: `${((day.sucesso + day.falha) / max) * 100}%` }}>
              {day.falha > 0 && <span className="fail" style={{ flexGrow: day.falha }} />}
              {day.sucesso > 0 && <span className="ok" style={{ flexGrow: day.sucesso }} />}
            </span>
            <small>{label(day).slice(0, 2)}</small>
          </li>
        ))}
      </ol>
    </figure>
  );
}

function Facts({ rows }) {
  return (
    <dl className="facts">
      {rows.filter(Boolean).map(([term, value]) => (
        <div key={term}><dt>{term}</dt><dd>{value}</dd></div>
      ))}
    </dl>
  );
}

function clock(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return `${formatDateTime(value)}:${String(date.getSeconds()).padStart(2, "0")}`;
}

export default function Console() {
  const profile = useProfile();
  const { navigate } = useRouter();
  const load = useLoad(() => api("/api/gestao/sistema"));
  const reload = useRef(load.reload);
  reload.current = load.reload;
  useEffect(() => {
    const timer = setInterval(() => reload.current(), MINUTE);
    return () => clearInterval(timer);
  }, []);

  // Mantém a última leitura na tela enquanto atualiza (e se uma atualização falhar).
  const last = useRef(null);
  if (load.data) last.current = load.data;
  const data = load.data ?? last.current;
  const [pressed, setPressed] = useState(false);
  const [done, setDone] = useState(false);
  const busy = pressed || (load.loading && Boolean(data));
  const refresh = () => {
    if (busy) return;
    setPressed(true);
    setDone(false);
    load.reload();
    setTimeout(() => setPressed(false), 700);
  };
  const failed = load.error && data;
  useEffect(() => {
    if (!busy && load.data && !load.loading && pressed === false) {
      setDone(true);
      const timer = setTimeout(() => setDone(false), 2500);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [busy, load.data, load.loading, pressed]);
  const jobs = data ? routines(data) : [];
  const notes = data ? findings(data, jobs) : [];
  const serious = notes.filter((item) => item.tone !== "info").length;
  const sessions = data ? data.sessions.team + data.sessions.admin : 0;

  return (
    <div className="page">
      <div>
        <section className="hero console">
          <p className="overline"><TerminalSquare size={14} aria-hidden="true" /> Central técnica · {longDate()}</p>
          <h1>{greeting()}, {displayName(profile.account).split(" ")[0]}.</h1>
          <p>
            {!data ? "Lendo o estado do sistema…"
              : serious === 0 ? "Rotinas em dia e nada fora do normal nos registros. O painel se atualiza a cada minuto."
                : `${serious} ${serious === 1 ? "ponto pede" : "pontos pedem"} atenção. Os detalhes estão em Pontos de atenção, logo abaixo.`}
          </p>
          <div className="hero-actions">
            <Link to="/gestao/logs" className="btn highlight lg"><ScrollText size={18} aria-hidden="true" /> Logs técnicos</Link>
            <button type="button" className="hero-link" onClick={refresh} disabled={busy} aria-busy={busy}>
              <RefreshCw size={16} aria-hidden="true" className={busy ? "spinning" : undefined} /> {busy ? "Atualizando…" : "Atualizar agora"}
            </button>
            {data && (
              <span className={`hero-stamp mono${done ? " fresh" : ""}`} role="status" aria-live="polite">
                {failed ? "falha ao atualizar · " : done ? "atualizado · " : ""}leitura {clock(data.generated_at)}
              </span>
            )}
          </div>
        </section>
        <div className="metrics enter">
          <Metric icon={serious ? ShieldAlert : CheckCircle2} tone={serious ? "gold" : "success"} label="Pontos de atenção"
            value={data ? number.format(serious) : "—"} hint={data ? `${notes.length - serious} informativos` : null} />
          <Metric icon={Users} tone="info" label="Sessões abertas" value={data ? number.format(sessions) : "—"}
            hint={data ? `${number.format(data.sessions.online)} online agora · ${number.format(data.sessions.admin)} na Gestão` : null} onClick={() => navigate("/gestao/pessoas")} />
          <Metric icon={KeyRound} tone={data?.logins.last_24h.bloqueado ? "gold" : undefined} label="Entradas em 24 h"
            value={data ? number.format(data.logins.last_24h.sucesso) : "—"}
            hint={data ? `${number.format(data.logins.last_24h.senha_incorreta)} senhas incorretas · ${number.format(data.logins.last_24h.bloqueado)} bloqueios` : null}
            onClick={() => navigate("/gestao/logs")} />
          <Metric icon={Database} label="Versão do banco" value={data?.database.migration ? `v${data.database.migration.version}` : "—"}
            hint={data?.database.migration ? `Migração aplicada ${timeAgo(data.database.migration.applied_at)}` : null} />
        </div>
      </div>

      {load.loading && !data ? <div className="grid grid-main"><LoadingCard lines={7} /><LoadingCard lines={6} /></div> : load.error && !data ? (
        <Card><Empty title="Não foi possível ler o estado do sistema" action={<Button onClick={load.reload} icon={RefreshCw}>Tentar de novo</Button>}>{load.error.message}</Empty></Card>
      ) : (
        <div className="grid grid-main enter">
          <div className="grid" style={{ alignContent: "start" }}>
            <Card title="Rotinas e coletores" description="Última execução registrada de cada rotina que roda dentro da API." flush>
              <ul className="list">
                {jobs.map((job) => (
                  <li key={job.key} className="list-item job-row">
                    <span className="metric-icon"><job.icon size={18} aria-hidden="true" /></span>
                    <div className="grow">
                      <strong><StatusDot state={job.state} /> {job.name}</strong>
                      <div className="meta">
                        {job.running ? "Executando agora" : job.state === "off" ? "Desligado nesta instalação" : job.lastOk ? `Último sucesso ${timeAgo(job.lastOk)}` : job.key === "balance" ? null : "Nenhuma execução registrada ainda"}
                        {job.took != null && job.lastOk ? ` · levou ${duration(job.took)}` : ""} · {job.every}
                      </div>
                      {job.detail && <div className="meta">{job.detail}</div>}
                      {job.error && <div className="job-error mono">{job.error}</div>}
                    </div>
                    <Badge tone={STATE[job.state].tone}>{STATE[job.state].label}</Badge>
                  </li>
                ))}
              </ul>
            </Card>

            <Card title="Entradas no sistema" description="Logins na equipe e na Gestão, com senhas incorretas e bloqueios."
              action={<Link to="/gestao/logs" className="btn ghost sm">Log de acessos <ArrowRight size={16} aria-hidden="true" /></Link>}>
              {!data.logins.since ? (
                <p className="muted">Nenhuma entrada registrada ainda. O registro começa com esta versão.</p>
              ) : (
                <div className="stack">
                  <LoginChart days={data.logins.days} />
                  <p className="subtle" style={{ fontSize: 13 }}>Registro desde {formatDateTime(data.logins.since)}, guardado por 90 dias.</p>
                  {data.logins.suspects.length > 0 && (
                    <div>
                      <h3 className="mini-title">Falhas nas últimas 24 h</h3>
                      <ul className="list">
                        {data.logins.suspects.map((row) => (
                          <li key={row.username} className="list-item compact">
                            <XCircle size={16} aria-hidden="true" className="subtle" />
                            <div className="grow"><strong className="mono">{row.username}</strong>{row.name && <span className="meta"> · {displayName(row.name)}</span>}</div>
                            <span className="meta">{number.format(row.failures)} {row.failures === 1 ? "falha" : "falhas"}{row.blocked ? ` · ${row.blocked} bloqueio${row.blocked > 1 ? "s" : ""}` : ""} · {timeAgo(row.last_at)}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </Card>

            <Card title="Notificações" description="Fila de envio e resultado por canal nos últimos 7 dias."
              action={<Link to="/gestao/logs?tipo=envios" className="btn ghost sm">Log de envios <ArrowRight size={16} aria-hidden="true" /></Link>} flush>
              <div className="table-wrap">
                <table className="table">
                  <thead><tr><th>Canal</th><th>No servidor</th><th className="r">Pessoas</th><th className="r">Enviados</th><th className="r">Falhas</th></tr></thead>
                  <tbody>
                    {Object.entries(CHANNEL).map(([key, label]) => {
                      const sent = data.notifications.last_7d[key];
                      const people = data.notifications.channels[key];
                      return (
                        <tr key={key}>
                          <td className="primary-cell"><strong>{label}</strong></td>
                          <td>{data.runtime.channels[key] ? <Badge tone="success">Configurado</Badge> : <Badge tone="neutral">Sem credencial</Badge>}</td>
                          <td className="r">{number.format(people?.enabled ?? 0)}{people?.with_error ? <span className="subtle"> ({people.with_error} com erro)</span> : null}</td>
                          <td className="r">{number.format(sent?.sent ?? 0)}</td>
                          <td className="r">{sent?.failed ? <Badge tone="danger">{number.format(sent.failed)}</Badge> : <span className="subtle">0</span>}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <p className="subtle card-foot">
                {number.format(data.notifications.alerts_7d)} alertas no sino em 7 dias · {data.notifications.queue.pending
                  ? `${number.format(data.notifications.queue.pending)} na fila desde ${formatDateTime(data.notifications.queue.oldest_at)}`
                  : "fila vazia"}
              </p>
            </Card>
          </div>

          <div className="grid" style={{ alignContent: "start" }}>
            <Card title="Pontos de atenção" description="Calculados a partir dos registros acima." flush className="findings-card">
              {notes.length === 0 ? (
                <Empty title="Nada fora do normal">Rotinas em dia, backup recente e nenhuma falha relevante de acesso ou envio.</Empty>
              ) : (
                <ul className="list">
                  {notes.map((item) => (
                    <li key={item.title} className={`list-item finding ${item.tone}`}>
                      <span className="finding-bar" aria-hidden="true" />
                      <div className="grow"><strong>{item.title}</strong><div className="meta">{item.text}</div></div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            <Card title="Banco de dados" action={<span className="metric-icon"><Database size={18} aria-hidden="true" /></span>}>
              <Facts rows={[
                ["PostgreSQL", <span className="mono">{data.database.version.split(" ")[0]}</span>],
                ["Tamanho", bytes(data.database.size_bytes)],
                ["Conexões", `${data.database.connections} de ${data.database.max_connections}`],
                ["No ar desde", formatDateTime(data.database.started_at)],
                ["Migração", data.database.migration ? `v${data.database.migration.version} · ${formatDateTime(data.database.migration.applied_at)}` : "—"],
              ]} />
              <h3 className="mini-title">Maiores tabelas</h3>
              <ul className="table-sizes">
                {data.database.largest_tables.map((table) => (
                  <li key={table.name}><span className="mono">{table.name}</span><span>{bytes(table.bytes)}{table.rows >= 0 ? ` · ~${number.format(table.rows)} linhas` : ""}</span></li>
                ))}
              </ul>
            </Card>

            <Card title="Backups" action={<Link to="/gestao/backup" className="btn ghost sm">Abrir</Link>}>
              <Facts rows={[
                ["Último", data.backups.last ? `${formatDateTime(data.backups.last.created_at)} · ${bytes(data.backups.last.size_bytes)}` : "Nenhum backup gerado"],
                ["Automático", data.backups.setting?.enabled ? `Ligado, ${String(data.backups.setting.hour).padStart(2, "0")}h, guarda ${data.backups.setting.keep}` : "Desligado"],
                ["Último automático", data.backups.last_scheduled_at ? timeAgo(data.backups.last_scheduled_at) : "Nenhum"],
                ["Guardados", `${number.format(data.backups.count)} · ${bytes(data.backups.total_bytes)}`],
              ]} />
            </Card>

            <Card title="Consumo de IA no mês" action={<Link to="/gestao/ia" className="btn ghost sm">Detalhes</Link>}>
              <Facts rows={[
                ["Chave", data.runtime.ai.configured ? <Badge tone="success">Configurada</Badge> : <Badge tone="neutral">Ausente</Badge>],
                ["Modelo", <span className="mono">{data.runtime.ai.model}</span>],
                ["Chamadas", `${number.format(data.ai.calls)} por ${number.format(data.ai.people)} ${data.ai.people === 1 ? "pessoa" : "pessoas"}`],
                ["Tokens", number.format(data.ai.tokens)],
                ["Custo estimado", `US$ ${Number(data.ai.cost_usd).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`],
                ["Última chamada", data.ai.last_at ? timeAgo(data.ai.last_at) : "Nenhuma no mês"],
              ]} />
            </Card>

            <Card title="API e acesso" action={<span className="metric-icon"><Server size={18} aria-hidden="true" /></span>}>
              <Facts rows={[
                ["Processo no ar desde", formatDateTime(data.runtime.started_at)],
                ["Python", <span className="mono">{data.runtime.python}</span>],
                ["Laços", [["pncp", "PNCP"], ["notifications", "envio"], ["backup", "backup"], ["balance", "balanços"], ["fiscal", "CAUC/Siconfi"]]
                  .map(([key, label]) => `${label} ${data.runtime.loops[key] ? "ligado" : "desligado"}`).join(" · ")],
                ["Túnel", data.runtime.access.tunnel ? (data.runtime.access.zero_trust ? `Cloudflare Access ativo · ${data.runtime.access.admin_emails} e-mail(s) de admin` : "Ativo, sem Cloudflare Access") : "Não configurado (só local/SSH)"],
                ["Contas", `${number.format(data.accounts.active)} ativas · ${number.format(data.accounts.admins)} admin · ${number.format(data.accounts.never_logged)} nunca entraram · ${number.format(data.accounts.disabled)} desativadas`],
                ["Auditoria (7 dias)", `${number.format(data.audit.admin_7d)} ações da administração · ${number.format(data.audit.denied_7d)} negadas ou com falha`],
              ]} />
            </Card>

            <Card title="Atalhos" flush>
              <ul className="list">
                {[["/gestao/operacao", "Visão da operação (grupos e carteiras)", Activity], ["/gestao/administradores", "Administradores", KeyRound], ["/gestao/atividade", "Atividade das equipes", Clock3], ["/avisos", "Comunicado do sistema", Mail], ["/gestao/ia", "Limites de IA", Cpu]].map(([href, label, Icon]) => (
                  <li key={href}><Link to={href} className="list-item"><span className="metric-icon"><Icon size={18} aria-hidden="true" /></span><span className="grow"><strong>{label}</strong></span><ArrowRight size={16} aria-hidden="true" className="subtle" /></Link></li>
                ))}
              </ul>
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}
