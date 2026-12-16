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
 * Nova pessoa (contador, contador-líder ou diretor financeiro). Com `group` o grupo é fixo; com `groups` aparece a escolha.
 * A senha inicial é gerada e mostrada uma única vez; a administração escolhe se a pessoa a troca no primeiro acesso.
 */
export function NewPerson({ group, groups, onClose, onDone }) {
  const toast = useToast();
  // A Diretoria não é grupo de trabalho: só recebe diretores, e o diretor vai para lá sozinho.
  const teams = (groups ?? []).filter((item) => !item.directorate);
  const board = (groups ?? []).find((item) => item.directorate);
  const [groupId, setGroupId] = useState(group?.id ?? teams[0]?.id ?? "");
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [typed, setTyped] = useState(false);
  const [role, setRole] = useState(group?.directorate ? "finance-director" : "accountant");
  const [password, setPassword] = useState(generatePassword);
  const [visible, setVisible] = useState(true);
  const [changeOnLogin, setChangeOnLogin] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [created, setCreated] = useState(null);
  const director = role === "finance-director";
  const target = group ?? (director && board) ?? teams.find((item) => item.id === groupId);
  const login = typed ? username : name.trim() ? usernameFor(name) : "";

  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await change({ operation: "create-account", group_id: target.id, username: login, name: name.trim(), password, role, change_on_login: changeOnLogin });
      setCreated({ name: name.trim(), username: login, password, group: director ? "Diretoria" : target.name, role, provisional: changeOnLogin });
    } catch (failure) {
      setError(failure.message);
      setBusy(false);
    }
  };

  if (created) {
    const label = created.provisional ? "Senha provisória" : "Senha";
    const text = `Monitor NAAP\nLogin: ${created.username}\n${label}: ${created.password}`;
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
          <p>{created.name} entrou {created.group === "Diretoria" ? "na Diretoria" : `no ${created.group}`} como <strong>{{ "team-lead": "contador-líder", "finance-director": "diretor financeiro" }[created.role] ?? "contador"}</strong>.</p>
          <dl className="access-sheet">
            <dt>Login</dt><dd className="mono">{created.username}</dd>
            <dt>{label}</dt><dd className="mono">{created.password}</dd>
          </dl>
          <Callout tone="warning">A senha aparece <strong>só agora</strong>. Entregue por um canal seguro. {created.provisional ? "No primeiro acesso a pessoa é obrigada a criar a própria senha." : "Ela continua valendo até a administração definir outra."}</Callout>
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
          <Field label="Perfil">
            <select className="select" value={role} disabled={Boolean(group?.directorate)} onChange={(event) => setRole(event.target.value)}>
              <option value="accountant">Contador</option>
              <option value="team-lead">Contador-líder</option>
              <option value="finance-director">Diretor financeiro</option>
            </select>
          </Field>
          {!group && (director ? (
            <Field label="Grupo" hint="O diretor fica na Diretoria, fora dos grupos de trabalho.">
              <input className="input" value="Diretoria" readOnly />
            </Field>
          ) : (
            <Field label="Grupo">
              <select className="select" required value={groupId} onChange={(event) => setGroupId(event.target.value)}>
                {teams.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </Field>
          ))}
          <Field label="Login" hint="Sugerido pelo nome; pode ser qualquer login. Minúsculas, números, ponto ou hífen.">
            <input className="input mono" required minLength={3} maxLength={64} pattern="[a-z0-9][a-z0-9._\-]{2,63}" autoCapitalize="none" spellCheck={false}
              placeholder="login" value={login} onChange={(event) => { setTyped(true); setUsername(event.target.value.trim().toLowerCase()); }} />
          </Field>
        </div>
        <Field label="Senha inicial" hint="Gerada automaticamente. Pode ser trocada aqui antes de cadastrar.">
          {(id) => (
            <div className="password-field">
              <input id={id} className="input mono" type={visible ? "text" : "password"} required minLength={8} maxLength={128} autoComplete="new-password" spellCheck={false}
                value={password} onChange={(event) => setPassword(event.target.value)} />
              <IconButton label={visible ? "Ocultar senha" : "Mostrar senha"} icon={visible ? EyeOff : Eye} onClick={() => setVisible((value) => !value)} />
              <IconButton label="Gerar outra senha" icon={Sparkles} onClick={() => setPassword(generatePassword())} />
            </div>
          )}
        </Field>
        <StrengthMeter value={password} />
        <label className="check-card">
          <input type="checkbox" checked={changeOnLogin} onChange={(event) => setChangeOnLogin(event.target.checked)} />
          <span><strong>Alterar senha ao logar</strong><small>No primeiro acesso, a pessoa precisa criar a própria senha antes de usar o sistema.</small></span>
        </label>
      </form>
    </Dialog>
  );
}
