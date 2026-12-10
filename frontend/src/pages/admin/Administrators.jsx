import { useState } from "react";
import { ShieldCheck, ShieldOff, UserPlus } from "lucide-react";
import { api } from "../../api.js";
import { Badge, Button, Callout, Card, Dialog, Empty, Field, LoadingCard, displayName, initials, useLoad, useToast } from "../../components/ui.jsx";

const send = (body) => api("/api/gestao/administradores", { method: "POST", body });

export default function Administrators() {
  const toast = useToast();
  const list = useLoad(() => api("/api/gestao/administradores"));
  const [creating, setCreating] = useState(false);
  const [revoking, setRevoking] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const create = async (event) => {
    event.preventDefault();
    const form = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    setError("");
    try {
      await send({ operation: "create-administrator", username: form.username, name: form.name, password: form.password });
      toast(`${form.name} agora é administrador geral.`);
      setCreating(false);
      list.reload();
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  };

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
          <p className="overline">Administração</p>
          <h1>Administradores</h1>
          <p>Contas com controle total: pessoas, grupos, clientes, ferramentas e avisos gerais. Mantenha o menor número possível.</p>
        </div>
        <Button variant="primary" icon={UserPlus} onClick={() => setCreating(true)}>Novo administrador</Button>
      </header>
      <Callout tone="warning">A última conta ativa não pode ser revogada, e toda alteração fica registrada na auditoria.</Callout>
      {list.loading ? <LoadingCard lines={4} /> : list.error ? <Card><Empty title="Não foi possível carregar">{list.error.message}</Empty></Card> : (
        <Card flush>
          <ul className="list">
            {list.data.map((admin) => (
              <li key={admin.username} className="list-item">
                <span className="avatar" aria-hidden="true">{initials(admin.name)}</span>
                <div className="grow">
                  <strong>{displayName(admin.name)} {admin.current && <span className="subtle">(você)</span>}</strong>
                  <div className="meta mono">{admin.username}</div>
                </div>
                {admin.enabled ? <Badge tone="admin">Ativo</Badge> : <Badge tone="neutral">Revogado</Badge>}
                {admin.enabled && !admin.current && <Button size="sm" variant="ghost" icon={ShieldOff} onClick={() => setRevoking(admin)}>Revogar</Button>}
              </li>
            ))}
          </ul>
        </Card>
      )}

      {creating && (
        <Dialog title="Novo administrador geral" onClose={() => setCreating(false)}
          footer={<><Button onClick={() => setCreating(false)}>Cancelar</Button><Button variant="primary" type="submit" form="admin-form" loading={busy} icon={ShieldCheck}>Cadastrar</Button></>}>
          <form id="admin-form" className="stack" onSubmit={create}>
            {error && <div className="callout danger" role="alert">{error}</div>}
            <Field label="Nome completo"><input className="input" name="name" required maxLength={100} autoFocus /></Field>
            <Field label="Usuário"><input className="input" name="username" required minLength={3} maxLength={64} pattern="[a-z0-9][a-z0-9._\-]{2,63}" autoCapitalize="none" /></Field>
            <Field label="Senha inicial" hint="Mínimo de 15 caracteres."><input className="input" name="password" type="password" required minLength={15} maxLength={128} autoComplete="new-password" /></Field>
          </form>
        </Dialog>
      )}
      {revoking && (
        <Dialog title="Revogar administrador?" onClose={() => setRevoking(null)}
          footer={<><Button onClick={() => setRevoking(null)}>Cancelar</Button><Button variant="danger" icon={ShieldOff} onClick={revoke}>Revogar acesso</Button></>}>
          <p><strong>{displayName(revoking.name)}</strong> perde o acesso à Gestão e as sessões abertas são encerradas.</p>
        </Dialog>
      )}
    </div>
  );
}
