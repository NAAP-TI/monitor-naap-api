// Notificações da conta: o catálogo (migração 0034) diz quais tipos estão liberados para a pessoa e o que
// cada um representa; aqui ela escolhe quais deles quer e por quais canais receber.
import { useCallback, useEffect, useRef, useState } from "react";
import { BellRing, Hash, Link2, Mail, MessageCircle, Save, Send, Unlink } from "lucide-react";
import { api } from "../api.js";
import { useProfile } from "../App.jsx";
import { Badge, Button, Callout, Card, LoadingCard, timeAgo, useToast } from "./ui.jsx";

// Tipos com escolha da pessoa (liga/desliga e canais externos). Os demais tipos liberados chegam sempre ao sino.
const CHOICES = ["publications", "changes", "deadlines", "contracts", "fiscal", "notices", "requests"];
const BID_TOPICS = ["publications", "changes", "deadlines", "contracts"];
const SHORT = { publications: "Licitações", changes: "Alterações", deadlines: "Prazos", contracts: "Contratos", fiscal: "Situação fiscal", notices: "Avisos", requests: "Solicitações" };

const CHANNELS = [
  { key: "email", label: "E-mail", icon: Mail, type: "email", placeholder: "voce@naap.com.br", hint: "Resumo com todos os alertas do momento." },
  { key: "whatsapp", label: "WhatsApp", icon: MessageCircle, type: "tel", placeholder: "(98) 99999-0000", hint: "Com DDD. Números de fora do Brasil: inclua o código do país." },
  { key: "telegram", label: "Telegram", icon: Send, hint: "Conecte pelo bot do NAAP Monitor, sem digitar número." },
  { key: "slack", label: "Slack", icon: Hash, placeholder: "U01AB2CD3EF", hint: "No Slack: seu perfil > ⋮ > Copiar ID de membro." },
];
const DAYS = [1, 2, 3, 5, 7];

function formOf(data) {
  const channels = {};
  for (const { key } of CHANNELS) {
    const channel = data.channels[key];
    channels[key] = { address: channel.address ?? "", enabled: channel.enabled, topics: channel.topics };
  }
  return { preferences: { ...data.preferences }, channels };
}

// O diretor financeiro não tem carteira: acompanha todos os clientes atendidos pelos grupos.
const COMPANY_HINTS = {
  publications: "Toda licitação publicada no PNCP pelos municípios e órgãos atendidos pela empresa, em todos os grupos.",
  contracts: "Novos contratos dos órgãos atendidos pela empresa: fornecedor, valor e vigência.",
  fiscal: "Nova pendência, regularização ou comprovação vencendo no CAUC de qualquer município atendido pela empresa.",
};

export default function NotificationSettings() {
  const toast = useToast();
  const profile = useProfile();
  const company = profile.role === "diretor";
  const [data, setData] = useState(null);
  const [form, setForm] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState("");
  const [linking, setLinking] = useState(false);
  const poll = useRef(null);

  const apply = useCallback((next) => { setData(next); setForm(formOf(next)); }, []);

  useEffect(() => {
    api("/api/perfil/notificacoes").then(apply, (failure) => setError(failure.message));
    return () => clearInterval(poll.current);
  }, [apply]);

  if (error) return <Card title="Notificações"><Callout tone="danger">{error}</Callout></Card>;
  if (!form) return <LoadingCard lines={6} />;

  const dirty = JSON.stringify(form) !== JSON.stringify(formOf(data));
  const setPref = (key, value) => setForm((current) => ({ ...current, preferences: { ...current.preferences, [key]: value } }));
  const setChannel = (key, patch) => setForm((current) => ({ ...current, channels: { ...current.channels, [key]: { ...current.channels[key], ...patch } } }));
  const toggleTopic = (key, topic) => {
    const topics = form.channels[key].topics;
    setChannel(key, { topics: topics.includes(topic) ? topics.filter((item) => item !== topic) : [...topics, topic] });
  };

  const save = async (next = form) => {
    setBusy(true);
    try {
      apply(await api("/api/perfil/notificacoes", { method: "PUT", body: next }));
      toast("Notificações salvas.");
      return true;
    } catch (failure) {
      toast(failure.message, "error");
      return false;
    } finally {
      setBusy(false);
    }
  };

  const test = async (key) => {
    setTesting(key);
    try {
      await api(`/api/perfil/notificacoes/${key}/teste`, { method: "POST" });
      toast("Teste enviado. Deve chegar em até um minuto.");
    } catch (failure) {
      toast(failure.message, "error");
    } finally {
      setTesting("");
    }
  };

  const connectTelegram = async () => {
    // Abre a aba antes da chamada para o navegador não bloquear o pop-up.
    const tab = window.open("", "_blank");
    setLinking(true);
    try {
      const { link } = await api("/api/perfil/notificacoes/telegram", { method: "POST" });
      if (tab) { tab.opener = null; tab.location.href = link; } else { location.href = link; }
      const started = Date.now();
      clearInterval(poll.current);
      poll.current = setInterval(async () => {
        const fresh = await api("/api/perfil/notificacoes").catch(() => null);
        if (fresh?.channels.telegram.address) {
          clearInterval(poll.current);
          setLinking(false);
          setData(fresh);
          setForm((current) => ({ ...current, channels: { ...current.channels, telegram: formOf(fresh).channels.telegram } }));
          toast("Telegram conectado.");
        } else if (Date.now() - started > 180000) {
          clearInterval(poll.current);
          setLinking(false);
        }
      }, 4000);
    } catch (failure) {
      tab?.close();
      setLinking(false);
      toast(failure.message, "error");
    }
  };

  const disconnectTelegram = () => save({ ...form, channels: { ...form.channels, telegram: { ...form.channels.telegram, address: "", enabled: false } } });

  const { preferences: prefs } = form;
  const monitor = data.monitor;
  const catalog = data.catalog ?? [];
  const topics = catalog.filter((item) => CHOICES.includes(item.topic))
    .map((item) => [item.topic, item.name, (company && COMPANY_HINTS[item.topic]) || item.description, item]);
  const always = catalog.filter((item) => !CHOICES.includes(item.topic));
  const channelTopics = topics.filter(([, , , item]) => item.external);
  const bids = topics.some(([key]) => BID_TOPICS.includes(key));

  return (
    <Card
      title="Notificações"
      description={company
        ? "Receba as licitações e os contratos de todos os clientes da empresa assim que saírem no PNCP."
        : "Escolha, entre as notificações liberadas para você, o que receber e por quais canais."}
      action={<BellRing size={20} className="subtle" aria-hidden="true" />}
    >
      <div className="stack" style={{ gap: 24 }}>
        {bids && <p className="subtle" style={{ fontSize: 13 }}>
          {monitor.running ? "Verificando o PNCP agora…"
            : monitor.last_collect_at ? `Última verificação no PNCP ${timeAgo(monitor.last_collect_at)}. O portal é consultado a cada 20 minutos.`
              : `O monitor consulta o PNCP a cada 20 minutos para os municípios e órgãos ${company ? "atendidos pela empresa" : "da sua carteira"}.`}
        </p>}

        <section aria-labelledby="notify-what">
          <h3 id="notify-what" className="overline" style={{ marginBottom: 4 }}>O que acompanhar</h3>
          {topics.map(([key, label, hint, item]) => (
            <div key={key} className="pref-row">
              <label htmlFor={`topic-${key}`} className="grow">
                <strong>{label}</strong>
                <span>{hint}</span>
                <small className="subtle notify-source">Fonte: {item.source} · {item.frequency}</small>
              </label>
              {key === "deadlines" && prefs.deadlines && (
                <select className="select compact" aria-label="Antecedência do lembrete" value={prefs.deadline_days} onChange={(event) => setPref("deadline_days", Number(event.target.value))}>
                  {DAYS.map((days) => <option key={days} value={days}>{days === 1 ? "1 dia antes" : `${days} dias antes`}</option>)}
                </select>
              )}
              <input id={`topic-${key}`} type="checkbox" role="switch" className="switch" checked={prefs[key]} onChange={(event) => setPref(key, event.target.checked)} />
            </div>
          ))}
          {always.map((item) => (
            <div key={item.topic} className="pref-row">
              <div className="grow">
                <strong>{item.name}</strong>
                <span>{item.description}</span>
                <small className="subtle notify-source">Fonte: {item.source} · {item.frequency}</small>
              </div>
              <Badge tone="neutral">Sempre no sino</Badge>
            </div>
          ))}
          <p className="subtle" style={{ fontSize: 13, marginTop: 8 }}>
            Os alertas ativados sempre aparecem no sino do topo da tela. Aqui só aparecem as notificações liberadas
            para você; se precisar de outra (por exemplo, licitações), peça à administração.
          </p>
        </section>

        <section aria-labelledby="notify-where">
          <div className="spread" style={{ marginBottom: 12 }}>
            <h3 id="notify-where" className="overline">Onde receber</h3>
            <label className="check" style={{ minHeight: 0, fontSize: 13 }}>
              <input type="checkbox" role="switch" className="switch" checked={prefs.paused} onChange={(event) => setPref("paused", event.target.checked)} />
              Pausar todos os canais
            </label>
          </div>
          {prefs.paused && <Callout tone="warning">Canais pausados: nada é enviado por e-mail, WhatsApp, Telegram ou Slack. O sino continua recebendo.</Callout>}
          <div className="channel-grid" style={{ marginTop: prefs.paused ? 12 : 0 }}>
            {CHANNELS.map((channel) => {
              const value = form.channels[channel.key];
              const stored = data.channels[channel.key];
              const ready = data.available[channel.key];
              const Icon = channel.icon;
              const savedAddress = (stored.address ?? "") === value.address && stored.address;
              return (
                <article key={channel.key} className={`channel-tile${value.enabled && ready ? " on" : ""}`}>
                  <header>
                    <span className="channel-icon" aria-hidden="true"><Icon size={18} strokeWidth={1.9} /></span>
                    <h4>{channel.label}</h4>
                    {!ready ? <Badge tone="neutral">Indisponível</Badge>
                      : stored.last_error ? <Badge tone="danger">Falhou</Badge>
                        : stored.enabled ? <Badge tone="success">Ativo</Badge> : <Badge tone="neutral">Desligado</Badge>}
                    <input
                      type="checkbox" role="switch" className="switch" aria-label={`Receber por ${channel.label}`}
                      disabled={!ready || (channel.key === "telegram" ? !stored.address : !value.address.trim())}
                      checked={value.enabled} onChange={(event) => setChannel(channel.key, { enabled: event.target.checked })}
                    />
                  </header>
                  {!ready ? (
                    <p className="subtle">A administração ainda não configurou este canal no servidor.</p>
                  ) : channel.key === "telegram" ? (
                    stored.address ? (
                      <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                        <span className="subtle" style={{ flex: 1 }}>Chat conectado{data.telegram_bot ? ` ao @${data.telegram_bot}` : ""}.</span>
                        <Button size="sm" variant="ghost" icon={Unlink} onClick={disconnectTelegram} disabled={busy}>Desconectar</Button>
                      </div>
                    ) : (
                      <div className="stack" style={{ gap: 6 }}>
                        <Button size="sm" icon={Link2} onClick={connectTelegram} loading={linking}>{linking ? "Aguardando o Telegram…" : "Conectar Telegram"}</Button>
                        <small className="subtle">{linking ? "No Telegram, toque em Iniciar. Esta tela atualiza sozinha." : channel.hint}</small>
                      </div>
                    )
                  ) : (
                    <div className="stack" style={{ gap: 6 }}>
                      <input
                        className="input" type={channel.type ?? "text"} inputMode={channel.type === "tel" ? "tel" : undefined}
                        aria-label={`${channel.label}: endereço`} placeholder={channel.placeholder} value={value.address} maxLength={254}
                        autoComplete={channel.type === "email" ? "email" : channel.type === "tel" ? "tel" : "off"}
                        onChange={(event) => setChannel(channel.key, { address: event.target.value, ...(event.target.value.trim() ? {} : { enabled: false }) })}
                      />
                      <small className="subtle">{channel.hint}</small>
                    </div>
                  )}
                  {ready && stored.last_error && <small className="error-text">{stored.last_error}</small>}
                  {ready && (
                    <>
                      <div className="chips" role="group" aria-label={`Alertas enviados por ${channel.label}`}>
                        {channelTopics.map(([topic, label]) => (
                          <button key={topic} type="button" className="chip" aria-pressed={value.topics.includes(topic)} disabled={!prefs[topic]} onClick={() => toggleTopic(channel.key, topic)}>
                            {SHORT[topic] ?? label}
                          </button>
                        ))}
                      </div>
                      <div className="row" style={{ justifyContent: "space-between", gap: 8 }}>
                        <small className="subtle">{stored.last_sent_at ? `Último envio ${timeAgo(stored.last_sent_at)}` : ""}</small>
                        <Button size="sm" variant="ghost" icon={Send} disabled={!savedAddress || dirty} loading={testing === channel.key} onClick={() => test(channel.key)} title={dirty ? "Salve antes de testar" : undefined}>
                          Enviar teste
                        </Button>
                      </div>
                    </>
                  )}
                </article>
              );
            })}
          </div>
        </section>

        <div className="form-actions">
          {dirty && <Button variant="ghost" onClick={() => setForm(formOf(data))} disabled={busy}>Descartar</Button>}
          <Button variant="primary" icon={Save} onClick={() => save()} loading={busy} disabled={!dirty}>Salvar notificações</Button>
        </div>
      </div>
    </Card>
  );
}
