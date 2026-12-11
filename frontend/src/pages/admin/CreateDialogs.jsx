// Cadastro manual pela Gestão: um grupo novo ou uma pessoa contratada individualmente.
// Só o administrador geral chega aqui (as rotas /api/gestao recusam contadores e líderes).
import { useState } from "react";
import { Copy, Eye, EyeOff, FolderPlus, Sparkles, UserPlus } from "lucide-react";
import { Button, Callout, Dialog, Field, IconButton, useToast } from "../../components/ui.jsx";
import { StrengthMeter, generatePassword } from "../../components/PasswordForm.jsx";
import { change, usernameFor } from "./shared.jsx";

export function NewGroup({ onClose, onDone }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async (event) => {
    event.preventDefault();
    const name = new FormData(event.currentTarget).get("name").trim();
    setBusy(true);
    setError("");
    try {
      await change({ operation: "create-group", name });
      toast(`${name} criado.`);
      onDone(name);
    } catch (failure) {
      setError(failure.message);
      setBusy(false);
    }
  };
  return (
    <Dialog title="Novo grupo" onClose={onClose}
      footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" type="submit" form="group-form" icon={FolderPlus} loading={busy}>Criar grupo</Button></>}>
      <form id="group-form" className="stack" onSubmit={submit}>
        {error && <div className="callout danger" role="alert">{error}</div>}
        <Field label="Nome do grupo" hint="Ex.: Grupo E, Equipe Agreste"><input className="input" name="name" required maxLength={100} autoFocus /></Field>
      </form>
    </Dialog>
  );
}

/**
 * Nova pessoa (contador ou contador-líder). Com `group` o grupo é fixo; com `groups` aparece a escolha.
 * A senha inicial é gerada, mostrada uma única vez e é provisória: a pessoa cria a própria no primeiro acesso.
 */
export function NewPerson({ group, groups, onClose, onDone }) {
  const toast = useToast();
  const [groupId, setGroupId] = useState(group?.id ?? groups?.[0]?.id ?? "");
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [typed, setTyped] = useState(false);
  const [role, setRole] = useState("accountant");
  const [password, setPassword] = useState(generatePassword);
  const [visible, setVisible] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [created, setCreated] = useState(null);
  const target = group ?? groups?.find((item) => item.id === groupId);
  const login = typed ? username : name.trim() ? usernameFor(name) : "";

  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await change({ operation: "create-account", group_id: target.id, username: login, name: name.trim(), password, role });
      setCreated({ name: name.trim(), username: login, password, group: target.name, lead: role === "team-lead" });
    } catch (failure) {
      setError(failure.message);
      setBusy(false);
    }
  };

  if (created) {
    const text = `Monitor NAAP\nUsuário: ${created.username}\nSenha provisória: ${created.password}`;
    const copy = async () => {
      try {
        await navigator.clipboard.writeText(text);
        toast("Acesso copiado.");
      } catch {
        toast("Não foi possível copiar. Selecione e copie manualmente.", "error");
      }
    };
    return (
      <Dialog title="Acesso criado" onClose={onDone}
        footer={<><Button icon={Copy} onClick={copy}>Copiar acesso</Button><Button variant="primary" onClick={onDone}>Concluir</Button></>}>
        <div className="stack">
          <p>{created.name} entrou no {created.group} como <strong>{created.lead ? "contador-líder" : "contador"}</strong>.</p>
          <dl className="access-sheet">
            <dt>Usuário</dt><dd className="mono">{created.username}</dd>
            <dt>Senha provisória</dt><dd className="mono">{created.password}</dd>
          </dl>
          <Callout tone="warning">A senha aparece <strong>só agora</strong>. Entregue por um canal seguro. No primeiro acesso a pessoa é obrigada a criar a própria senha.</Callout>
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog title={group ? `Nova pessoa · ${group.name}` : "Nova pessoa"} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" type="submit" form="person-form" icon={UserPlus} loading={busy} disabled={!target}>Cadastrar</Button></>}>
      <form id="person-form" className="stack" onSubmit={submit}>
        {error && <div className="callout danger" role="alert">{error}</div>}
        <Field label="Nome completo"><input className="input" required maxLength={100} autoFocus value={name} onChange={(event) => setName(event.target.value)} /></Field>
        <div className="form-grid">
          {!group && (
            <Field label="Grupo">
              <select className="select" required value={groupId} onChange={(event) => setGroupId(event.target.value)}>
                {(groups ?? []).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </Field>
          )}
          <Field label="Papel">
            <select className="select" value={role} onChange={(event) => setRole(event.target.value)}>
              <option value="accountant">Contador</option>
              <option value="team-lead">Contador-líder</option>
            </select>
          </Field>
          <Field label="Usuário" hint="Sugerido pelo nome. Minúsculas, números, ponto ou hífen.">
            <input className="input mono" required minLength={3} maxLength={64} pattern="[a-z0-9][a-z0-9._\-]{2,63}" autoCapitalize="none" spellCheck={false}
              placeholder="nome.sobrenome" value={login} onChange={(event) => { setTyped(true); setUsername(event.target.value.trim().toLowerCase()); }} />
          </Field>
        </div>
        <Field label="Senha inicial" hint="Gerada automaticamente; é provisória e a pessoa troca no primeiro acesso.">
          {(id) => (
            <div className="password-field">
              <input id={id} className="input mono" type={visible ? "text" : "password"} required minLength={15} maxLength={128} autoComplete="new-password" spellCheck={false}
                value={password} onChange={(event) => setPassword(event.target.value)} />
              <IconButton label={visible ? "Ocultar senha" : "Mostrar senha"} icon={visible ? EyeOff : Eye} onClick={() => setVisible((value) => !value)} />
              <IconButton label="Gerar outra senha" icon={Sparkles} onClick={() => setPassword(generatePassword())} />
            </div>
          )}
        </Field>
        <StrengthMeter value={password} />
      </form>
    </Dialog>
  );
}
