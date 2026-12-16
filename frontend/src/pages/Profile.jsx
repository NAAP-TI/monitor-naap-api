import { BellRing, KeyRound, Lightbulb, LogOut } from "lucide-react";
import { signOut } from "../api.js";
import { useProfile } from "../App.jsx";
import { Link } from "../router.jsx";
import NotificationSettings from "../components/NotificationSettings.jsx";
import PasswordForm from "../components/PasswordForm.jsx";
import { Button, Callout, Card, ROLE, RoleBadge, displayName, initials, useToast } from "../components/ui.jsx";

export default function Profile() {
  const profile = useProfile();
  const toast = useToast();
  const cities = profile.municipalities.length;

  return (
    <div className="page">
      <section className="hero compact">
        <div className="row" style={{ gap: 20 }}>
          <span className="avatar" style={{ width: 64, height: 64, fontSize: 20 }} aria-hidden="true">{initials(profile.account)}</span>
          <div>
            <p className="overline" style={{ marginBottom: 6 }}>{ROLE[profile.role].label}</p>
            <h1>{displayName(profile.account)}</h1>
            <p style={{ marginTop: 6 }}>{profile.role === "admin" ? "Gestão de pessoas, grupos e ferramentas"
              : profile.role === "diretor" ? "Licitações e contratos de todos os clientes da empresa"
                : `${profile.group} · ${cities} ${cities === 1 ? "município" : "municípios"} na carteira`}</p>
          </div>
        </div>
      </section>

      <div className="grid grid-main">
        {profile.role === "admin" ? (
          <Card title="Notificações" action={<BellRing size={20} className="subtle" aria-hidden="true" />}>
            <Callout tone="info">Os alertas do PNCP acompanham a carteira de cada contador e líder. Cada pessoa escolhe em Meu perfil o que receber e por quais canais.</Callout>
          </Card>
        ) : <NotificationSettings />}
        <div className="grid">
          <Card title="Conta">
            <dl className="kv">
              <dt>Nome</dt><dd>{displayName(profile.account)}</dd>
              <dt>Papel</dt><dd><RoleBadge role={profile.role} /></dd>
              <dt>{profile.role === "admin" || profile.role === "diretor" ? "Escopo" : "Grupo"}</dt><dd>{profile.role === "admin" || profile.role === "diretor" ? "Todos os grupos" : profile.group}</dd>
              <dt>Sessão</dt><dd>Expira após 8 horas</dd>
              {profile.role !== "admin" && <><dt>Senha</dt><dd>Definida pela administração</dd></>}
            </dl>
            <Button icon={LogOut} block style={{ marginTop: 16 }} onClick={async () => { await signOut().catch(() => {}); location.replace("/"); }}>Sair da conta</Button>
          </Card>
          {profile.role === "admin" && (
            <Card title="Trocar senha" description="As outras sessões abertas com a sua conta são encerradas." action={<KeyRound size={20} className="subtle" aria-hidden="true" />}>
              <PasswordForm onDone={() => toast("Senha alterada.")} />
            </Card>
          )}
          {profile.role !== "admin" && (
            <Card title="Ideias para o sistema" description="Sentiu falta de alguma ferramenta ou algo poderia ser mais simples? Conte para a Gestão." action={<Lightbulb size={20} className="subtle" aria-hidden="true" />}>
              <Link to="/sugestoes" className="btn secondary block">Enviar ou acompanhar sugestões</Link>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
