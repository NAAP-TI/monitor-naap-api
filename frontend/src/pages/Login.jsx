import { useState } from "react";
import { BellRing, Briefcase, FileSearch, LogIn } from "lucide-react";
import { signIn } from "../api.js";
import { Button, Callout, Field } from "../components/ui.jsx";

export default function Login({ onSignedIn }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      await signIn(String(form.get("username")).trim(), String(form.get("password")));
      if (location.pathname !== "/" && ["/entrar"].includes(location.pathname)) history.replaceState(null, "", "/");
      await onSignedIn();
    } catch (failure) {
      setError(failure.message);
      setBusy(false);
    }
  };

  return (
    <div className="login">
      <section className="login-art" aria-label="Sobre o NAAP Monitor">
        <div className="brand" style={{ padding: 0 }}>
          <span className="emblem" aria-hidden="true"><i /><i /><i /></span>
          <span className="brand-name">NAAP <b>Monitor</b></span>
        </div>
        <div>
          <h1>A carteira pública sob <em>controle</em>, todos os dias.</h1>
          <p>Licitações dos seus clientes, avisos da equipe e ferramentas feitas para a rotina da contabilidade pública, em um só lugar.</p>
        </div>
        <div className="ledger" aria-hidden="true">
          <div><Briefcase size={18} /> Carteira de prefeituras e entidades</div>
          <div><FileSearch size={18} /> Consulta oficial ao PNCP</div>
          <div><BellRing size={18} /> Avisos de prazos e serviços críticos</div>
        </div>
      </section>

      <section className="login-form">
        <form onSubmit={submit} noValidate={false}>
          <div>
            <p className="overline" style={{ marginBottom: 8 }}>Acesso interno</p>
            <h2>Entrar no NAAP Monitor</h2>
            <p className="muted" style={{ marginTop: 8 }}>Use o usuário e a senha fornecidos pela administração.</p>
          </div>
          {error && <Callout tone="danger">{error}</Callout>}
          <Field label="Usuário">
            <input className="input" name="username" autoComplete="username" required minLength={3} maxLength={64} autoCapitalize="none" spellCheck={false} autoFocus />
          </Field>
          <Field label="Senha">
            <input className="input" name="password" type="password" autoComplete="current-password" required maxLength={128} />
          </Field>
          <Button variant="primary" size="lg" type="submit" loading={busy} icon={LogIn} block>Entrar</Button>
          <p className="subtle" style={{ fontSize: 13, textAlign: "center" }}>Esqueceu a senha? Fale com o administrador geral do seu grupo.</p>
        </form>
      </section>
    </div>
  );
}
