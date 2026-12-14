import { useState } from "react";
import { Eye, EyeOff, KeyRound, LogIn, ShieldCheck, User } from "lucide-react";
import { signIn } from "../api.js";
import AccessLayout from "../components/AccessLayout.jsx";
import { Button, Callout } from "../components/ui.jsx";

export default function Login({ onSignedIn }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [reveal, setReveal] = useState(false);
  const [caps, setCaps] = useState(false);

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

  return (
    <AccessLayout>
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
    </AccessLayout>
  );
}
