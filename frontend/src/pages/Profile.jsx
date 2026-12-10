import { useEffect, useState } from "react";
import { BellRing, LogOut, Save } from "lucide-react";
import { api, signOut } from "../api.js";
import { useProfile } from "../App.jsx";
import { Button, Callout, Card, ROLE, RoleBadge, displayName, initials, useToast } from "../components/ui.jsx";

const PREFERENCES = [
  ["publications", "Novas licitações", "Publicações dos órgãos da sua carteira no PNCP."],
  ["changes", "Retificações e suspensões", "Alterações em licitações que você já acompanha."],
  ["deadlines", "Prazos de licitação", "Lembretes antes do encerramento das propostas."],
];

export default function Profile() {
  const profile = useProfile();
  const toast = useToast();
  const [prefs, setPrefs] = useState(null);
  const [saved, setSaved] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api("/api/perfil/notificacoes").then((data) => { setPrefs(data); setSaved(data); }, (failure) => setError(failure.message));
  }, []);

  const save = async () => {
    setBusy(true);
    try {
      const data = await api("/api/perfil/notificacoes", { method: "PUT", body: prefs });
      setPrefs(data); setSaved(data);
      toast("Preferências salvas.");
    } catch (failure) {
      toast(failure.message, "error");
    } finally {
      setBusy(false);
    }
  };

  const changed = prefs && saved && PREFERENCES.some(([key]) => prefs[key] !== saved[key]);
  const cities = profile.municipalities.length;

  return (
    <div className="page">
      <section className="hero compact">
        <div className="row" style={{ gap: 20 }}>
          <span className="avatar" style={{ width: 64, height: 64, fontSize: 20 }} aria-hidden="true">{initials(profile.account)}</span>
          <div>
            <p className="overline" style={{ marginBottom: 6 }}>{ROLE[profile.role].label}</p>
            <h1>{displayName(profile.account)}</h1>
            <p style={{ marginTop: 6 }}>{profile.group}{profile.role !== "admin" ? ` · ${cities} ${cities === 1 ? "município" : "municípios"} na carteira` : ""}</p>
          </div>
        </div>
      </section>

      <div className="grid grid-main">
        <Card title="Preferências de avisos" description="Escolha o que você quer receber quando o monitoramento automático estiver ativo." action={<BellRing size={20} className="subtle" aria-hidden="true" />}>
          {error ? <Callout tone="danger">{error}</Callout> : (
            <div className="stack">
              {PREFERENCES.map(([key, label, hint]) => (
                <label key={key} className="spread" style={{ minHeight: 56, borderTop: "1px solid var(--border-subtle)", paddingTop: 12 }}>
                  <span><strong style={{ display: "block" }}>{label}</strong><span className="subtle" style={{ fontSize: 13 }}>{hint}</span></span>
                  <input type="checkbox" role="switch" className="switch" disabled={!prefs} checked={prefs?.[key] ?? false} onChange={(event) => setPrefs((current) => ({ ...current, [key]: event.target.checked }))} />
                </label>
              ))}
              <Callout tone="info">O envio por e-mail, Slack e WhatsApp está em desenvolvimento. Suas escolhas já ficam salvas.</Callout>
              <div className="form-actions"><Button variant="primary" icon={Save} onClick={save} loading={busy} disabled={!changed}>Salvar preferências</Button></div>
            </div>
          )}
        </Card>
        <Card title="Conta">
          <dl className="kv">
            <dt>Nome</dt><dd>{displayName(profile.account)}</dd>
            <dt>Papel</dt><dd><RoleBadge role={profile.role} /></dd>
            <dt>Grupo</dt><dd>{profile.group}</dd>
            <dt>Sessão</dt><dd>Expira após 8 horas</dd>
          </dl>
          <p className="subtle" style={{ fontSize: 13, margin: "16px 0" }}>Para trocar a senha, fale com a administração geral.</p>
          <Button icon={LogOut} block onClick={async () => { await signOut().catch(() => {}); location.replace("/"); }}>Sair da conta</Button>
        </Card>
      </div>
    </div>
  );
}
