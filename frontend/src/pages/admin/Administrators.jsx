import { useState } from "react";
import { Copy, Eye, EyeOff, KeyRound, ShieldCheck, ShieldOff, Sparkles, UserPlus } from "lucide-react";
import { api } from "../../api.js";
import { StrengthMeter, generatePassword } from "../../components/PasswordForm.jsx";
import { Badge, Button, Callout, Card, Dialog, Empty, Field, IconButton, LoadingCard, displayName, initials, timeAgo, useLoad, useToast } from "../../components/ui.jsx";
import { usernameFor } from "./shared.jsx";

const send = (body) => api("/api/gestao/administradores", { method: "POST", body });

/** Senha gerada, visível, com medidor e troca obrigatória no primeiro acesso (igual a Pessoas e acessos). */
function PasswordFields({ password, setPassword, changeOnLogin, setChangeOnLogin, optional }) {
  const [visible, setVisible] = useState(true);
  return (
    <>
      <Field label={optional ? "Nova senha" : "Senha inicial"} hint={optional ? "Deixe em branco para manter a senha atual e só exigir a troca." : "Gerada automaticamente. Pode ser trocada aqui antes de cadastrar."}>
        {(id) => (
          <div className="password-field">
            <input id={id} className="input mono" type={visible ? "text" : "password"} required={!optional} minLength={8} maxLength={128} autoComplete="new-password" spellCheck={false}
              value={password} onChange={(event) => setPassword(event.target.value)} />
            <IconButton label={visible ? "Ocultar senha" : "Mostrar senha"} icon={visible ? EyeOff : Eye} onClick={() => setVisible((value) => !value)} />
            <IconButton label="Gerar outra senha" icon={Sparkles} onClick={() => setPassword(generatePassword())} />
          </div>
        )}
      </Field>
      {password && <StrengthMeter value={password} />}
      <label className="check-card">
        <input type="checkbox" checked={changeOnLogin} onChange={(event) => setChangeOnLogin(event.target.checked)} />
        <span><strong>Alterar senha ao logar</strong><small>No primeiro acesso, a pessoa precisa criar a própria senha antes de usar a Gestão.</small></span>
      </label>
    </>
  );
}

function AccessSheet({ created, onDone }) {
  const toast = useToast();
  const label = created.provisional ? "Senha provisória" : "Senha";
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(`Monitor NAAP (Gestão)\nLogin: ${created.username}\n${label}: ${created.password}`);
      toast("Acesso copiado.");
    } catch {
      toast("Não foi possível copiar. Selecione e copie manualmente.", "error");
    }
  };
  return (
    <Dialog title={created.reset ? "Acesso atualizado" : "Acesso criado"} onClose={onDone}
      footer={<>{created.password && <Button icon={Copy} onClick={copy}>Copiar acesso</Button>}<Button variant="primary" onClick={onDone}>Concluir</Button></>}>
      <div className="stack">
        <p>{created.reset
          ? <>O acesso de <strong>{displayName(created.name)}</strong> foi atualizado{created.password ? " e as sessões abertas foram encerradas" : ""}.</>
          : <><strong>{displayName(created.name)}</strong> agora é administrador geral.</>}</p>
        {created.password ? (
          <>
            <dl className="access-sheet">
              <dt>Login</dt><dd className="mono">{created.username}</dd>
              <dt>{label}</dt><dd className="mono">{created.password}</dd>
            </dl>
            <Callout tone="warning">A senha aparece <strong>só agora</strong>. Entregue por um canal seguro. {created.provisional ? "No primeiro acesso a pessoa é obrigada a criar a própria senha; até lá, a Gestão fica bloqueada para ela." : "Ela continua valendo até ser trocada."}</Callout>
          </>
        ) : <Callout tone="info">A senha atual foi mantida. No próximo acesso a pessoa terá de criar uma senha nova.</Callout>}
      </div>
    </Dialog>
  );
}

function NewAdministrator({ onClose, onDone }) {
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [typed, setTyped] = useState(false);
  const [password, setPassword] = useState(generatePassword);
  const [changeOnLogin, setChangeOnLogin] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [created, setCreated] = useState(null);
  const login = typed ? username : name.trim() ? usernameFor(name) : "";

  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await send({ operation: "create-administrator", username: login, name: name.trim(), password, change_on_login: changeOnLogin });
      setCreated({ name: name.trim(), username: login, password, provisional: changeOnLogin });
    } catch (failure) {
      setError(failure.message);
      setBusy(false);
    }
  };

  if (created) return <AccessSheet created={created} onDone={onDone} />;
  return (
    <Dialog title="Novo administrador geral" onClose={onClose}
      footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" type="submit" form="admin-form" loading={busy} icon={ShieldCheck}>Cadastrar</Button></>}>
      <form id="admin-form" className="stack" onSubmit={submit}>
        {error && <div className="callout danger" role="alert">{error}</div>}
        <Field label="Nome completo"><input className="input" required maxLength={100} autoFocus value={name} onChange={(event) => setName(event.target.value)} /></Field>
        <Field label="Login" hint="Sugerido pelo nome; pode ser qualquer login. Minúsculas, números, ponto ou hífen.">
          <input className="input mono" required minLength={3} maxLength={64} pattern="[a-z0-9][a-z0-9._\-]{2,63}" autoCapitalize="none" spellCheck={false}
            placeholder="login" value={login} onChange={(event) => { setTyped(true); setUsername(event.target.value.trim().toLowerCase()); }} />
        </Field>
        <PasswordFields password={password} setPassword={setPassword} changeOnLogin={changeOnLogin} setChangeOnLogin={setChangeOnLogin} />
      </form>
    </Dialog>
  );
}

function ResetAdministrator({ admin, onClose, onDone }) {
  const [password, setPassword] = useState(generatePassword);
  const [changeOnLogin, setChangeOnLogin] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [created, setCreated] = useState(null);

  const submit = async (event) => {
    event.preventDefault();
    if (!password && !changeOnLogin) {
      setError("Informe uma senha nova ou marque a troca no próximo acesso.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await send({ operation: "set-administrator-password", username: admin.username, change_on_login: changeOnLogin, ...(password ? { password } : {}) });
      setCreated({ name: admin.name, username: admin.username, password, provisional: changeOnLogin, reset: true });
    } catch (failure) {
      setError(failure.message);
      setBusy(false);
    }
  };

  if (created) return <AccessSheet created={created} onDone={onDone} />;
  return (
    <Dialog title={`Acesso · ${displayName(admin.name)}`} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" type="submit" form="admin-reset" loading={busy} icon={KeyRound}>Salvar</Button></>}>
      <form id="admin-reset" className="stack" onSubmit={submit}>
        {error && <div className="callout danger" role="alert">{error}</div>}
        <PasswordFields optional password={password} setPassword={setPassword} changeOnLogin={changeOnLogin} setChangeOnLogin={setChangeOnLogin} />
      </form>
    </Dialog>
  );
}

export default function Administrators() {
  const toast = useToast();
  const list = useLoad(() => api("/api/gestao/administradores"));
  const [creating, setCreating] = useState(false);
  const [resetting, setResetting] = useState(null);
  const [revoking, setRevoking] = useState(null);

  const revoke = async () => {
    try {
      await send({ operation: "revoke-administrator", username: revoking.username });
      toast("Acesso de administrador revogado.");
      setRevoking(null);
      list.reload();
    } catch (failure) {
      toast(failure.message, "error");
    }
  };

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <p className="overline">Sistema</p>
          <h1>Administradores</h1>
          <p>Contas com controle total: pessoas, grupos, clientes, ferramentas e comunicados do sistema. Mantenha o menor número possível.</p>
        </div>
        <Button variant="primary" icon={UserPlus} onClick={() => setCreating(true)}>Novo administrador</Button>
      </header>
      <Callout tone="warning">A última conta ativa não pode ser revogada, e toda alteração fica registrada na auditoria. Administrador com senha provisória só usa a Gestão depois de criar a própria senha.</Callout>
      {list.loading ? <LoadingCard lines={4} /> : list.error ? <Card><Empty title="Não foi possível carregar">{list.error.message}</Empty></Card> : (
        <Card flush>
          <ul className="list">
            {list.data.map((admin) => (
              <li key={admin.username} className="list-item">
                <span className="avatar" aria-hidden="true">{initials(admin.name)}</span>
                <div className="grow">
                  <strong>{displayName(admin.name)} {admin.current && <span className="subtle">(você)</span>}</strong>
                  <div className="meta"><span className="mono">{admin.username}</span> · {admin.last_login_at ? `último acesso ${timeAgo(admin.last_login_at)}` : "sem acesso registrado"}</div>
                </div>
                {admin.enabled && admin.change_on_login && <Badge tone="warning">Senha provisória</Badge>}
                {admin.enabled ? <Badge tone="admin">Ativo</Badge> : <Badge tone="neutral">Revogado</Badge>}
                {admin.enabled && !admin.current && <>
                  <Button size="sm" variant="ghost" icon={KeyRound} onClick={() => setResetting(admin)}>Acesso</Button>
                  <Button size="sm" variant="ghost" icon={ShieldOff} onClick={() => setRevoking(admin)}>Revogar</Button>
                </>}
              </li>
            ))}
          </ul>
        </Card>
      )}

      {creating && <NewAdministrator onClose={() => setCreating(false)} onDone={() => { setCreating(false); list.reload(); }} />}
      {resetting && <ResetAdministrator admin={resetting} onClose={() => setResetting(null)} onDone={() => { setResetting(null); list.reload(); }} />}
      {revoking && (
        <Dialog title="Revogar administrador?" onClose={() => setRevoking(null)}
          footer={<><Button onClick={() => setRevoking(null)}>Cancelar</Button><Button variant="danger" icon={ShieldOff} onClick={revoke}>Revogar acesso</Button></>}>
          <p><strong>{displayName(revoking.name)}</strong> perde o acesso à Gestão e as sessões abertas são encerradas.</p>
        </Dialog>
      )}
    </div>
  );
}
