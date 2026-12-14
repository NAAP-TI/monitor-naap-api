import { useEffect, useState } from "react";
import { Eye, EyeOff, KeyRound, LogIn, ShieldCheck, User } from "lucide-react";
import { signIn } from "../api.js";
import { Button, Callout } from "../components/ui.jsx";
const logo = `${import.meta.env.BASE_URL}naap-logo.png`;

const STATUS = {
  checking: ["Verificando serviço", "neutral"],
  ok: ["Serviço operacional", "ok"],
  down: ["Serviço indisponível", "down"],
};

export default function Login({ onSignedIn }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [reveal, setReveal] = useState(false);
  const [caps, setCaps] = useState(false);
  const [status, setStatus] = useState("checking");

  useEffect(() => {
    let alive = true;
    fetch("/api/saude", { cache: "no-store" })
      .then((response) => alive && setStatus(response.ok ? "ok" : "down"))
      .catch(() => alive && setStatus("down"));
    return () => { alive = false; };
  }, []);

  const submit = async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setError("");
    try {
      await signIn(String(form.get("username")).trim(), String(form.get("password")));
      if (location.pathname === "/entrar") history.replaceState(null, "", "/");
      await onSignedIn();
    } catch (failure) {
      setError(failure.message);
      setBusy(false);
    }
  };

  const capsCheck = (event) => setCaps(Boolean(event.getModifierState?.("CapsLock")));
  const [statusLabel, statusTone] = STATUS[status];

  return (
    <div className="access">
      <header className="access-bar">
        <div className="access-brand">
          <img src={logo} alt="NAAP · Núcleo de Assessoria à Administração Pública" width="120" height="44" />
          <span className="access-system"><strong>NAAP Monitor</strong><small>Sistema interno</small></span>
        </div>
        <span className={`access-status ${statusTone}`} role="status"><i aria-hidden="true" />{statusLabel}</span>
      </header>

      <main className="access-main">
        <form className="access-panel" onSubmit={submit}>
          <div className="access-panel-head">
            <ShieldCheck size={22} aria-hidden="true" />
            <div>
              <h1>Acesso ao sistema</h1>
              <p>Área restrita a colaboradores autorizados.</p>
            </div>
          </div>

          <div className="access-panel-body">
            {error && <Callout tone="danger">{error}</Callout>}
            <label className="field">
              <span>Usuário</span>
              <span className="access-input">
                <User size={17} aria-hidden="true" />
                <input className="input" name="username" autoComplete="username" required minLength={3} maxLength={64}
                  autoCapitalize="none" spellCheck={false} autoFocus placeholder="nome.sobrenome" />
              </span>
            </label>
            <label className="field">
              <span>Senha</span>
              <span className="access-input">
                <KeyRound size={17} aria-hidden="true" />
                <input className="input" name="password" type={reveal ? "text" : "password"} autoComplete="current-password"
                  required maxLength={128} onKeyUp={capsCheck} onKeyDown={capsCheck} />
                <button type="button" className="access-reveal" onClick={() => setReveal((value) => !value)}
                  aria-label={reveal ? "Ocultar senha" : "Mostrar senha"} aria-pressed={reveal}>
                  {reveal ? <EyeOff size={17} /> : <Eye size={17} />}
                </button>
              </span>
              {caps && <small className="access-caps" role="alert">Caps Lock está ativado.</small>}
            </label>
            <Button variant="primary" size="lg" type="submit" loading={busy} icon={LogIn} block>Entrar</Button>
          </div>

        </form>
      </main>

      <footer className="access-footer">
        <span>© {new Date().getFullYear()} NAAP · Núcleo de Assessoria à Administração Pública · Uso exclusivo interno</span>
        <span>Problemas de acesso: equipe de TI</span>
      </footer>
    </div>
  );
}
