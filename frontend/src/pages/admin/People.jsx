import { useMemo, useState } from "react";
import { ArrowRightLeft, Ban, Briefcase, Eye, EyeOff, Handshake, IdCard, KeyRound, Lightbulb, Link2, Plus, Search, SlidersHorizontal, Sparkles, Trash2, UserPlus } from "lucide-react";
import { api } from "../../api.js";
import { Link } from "../../router.jsx";
import {
  Badge, Button, Callout, Card, Dialog, Empty, Field, IconButton, LoadingCard, displayName, formatCnpj, initials, useLoad, useToast,
} from "../../components/ui.jsx";
import { GroupPicker, change, useGroups, useSelectedGroup } from "./shared.jsx";
import { StrengthMeter, generatePassword } from "../../components/PasswordForm.jsx";
import { NewPerson } from "./CreateDialogs.jsx";
import { MoveMember, TransferPortfolio } from "./MemberMoves.jsx";

function Assign({ group, directory, person, onClose, onDone }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [target, setTarget] = useState("");
  const options = [
    ...directory.municipalities.map((city) => ({ key: `${city.ibge}:`, label: `${city.name} (município inteiro)`, ibge: city.ibge, cnpj: null })),
    ...directory.entities.map((entity) => ({ key: `${entity.ibge}:${entity.cnpj}`, label: `${entity.name} · ${formatCnpj(entity.cnpj)}`, ibge: entity.ibge, cnpj: entity.cnpj })),
  ];
  const submit = async () => {
    const option = options.find((item) => item.key === target);
    setBusy(true);
    try {
      await change({ operation: "assign", group_id: group.id, username: person.username, ibge: option.ibge, cnpj: option.cnpj });
      toast(`${option.label.split(" (")[0]} atribuído a ${displayName(person.name)}.`);
      onDone();
    } catch (failure) {
      toast(failure.message, "error");
      setBusy(false);
    }
  };
  return (
    <Dialog title={`Atribuir cliente · ${displayName(person.name)}`} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" icon={Link2} loading={busy} disabled={!target} onClick={submit}>Atribuir</Button></>}>
      {options.length === 0 ? (
        <Empty title="Nenhum cliente cadastrado neste grupo" action={<Link className="btn primary" to={`/gestao/estrutura?grupo=${group.id}`}>Cadastrar municípios e entidades</Link>} />
      ) : (
        <Field label="Cliente">
          <select className="select" value={target} onChange={(event) => setTarget(event.target.value)} autoFocus>
            <option value="" disabled>Escolha um município ou entidade</option>
            {options.map((option) => <option key={option.key} value={option.key}>{option.label}</option>)}
          </select>
        </Field>
      )}
    </Dialog>
  );
}

function Access({ group, person, onClose, onDone }) {
  const toast = useToast();
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [visible, setVisible] = useState(false);
  const [changeOnLogin, setChangeOnLogin] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const mismatch = confirmation && password !== confirmation;
  const nothing = !password && changeOnLogin === Boolean(person.change_on_login);
  const generate = () => {
    const value = generatePassword();
    setPassword(value);
    setConfirmation(value);
    setVisible(true);
  };
  const submit = async (event) => {
    event.preventDefault();
    if (password && password !== confirmation) return;
    setBusy(true);
    setError("");
    try {
      await change({ operation: "set-password", group_id: group.id, username: person.username, password: password || null, change_on_login: changeOnLogin });
      toast(password ? `Senha de ${displayName(person.name)} redefinida. As sessões abertas foram encerradas.` : "Opção de acesso atualizada.");
      onDone();
    } catch (failure) {
      setError(failure.message);
      setBusy(false);
    }
  };
  const type = visible ? "text" : "password";
  return (
    <Dialog title={`Acesso · ${displayName(person.name)}`} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" type="submit" form="access-form" icon={KeyRound} loading={busy} disabled={nothing || mismatch || (password && !confirmation)}>Salvar</Button></>}>
      <form id="access-form" className="stack" onSubmit={submit}>
        {error && <div className="callout danger" role="alert">{error}</div>}
        <Field label="Login"><input className="input mono" value={person.username} readOnly /></Field>
        <Field label="Nova senha" hint="Deixe em branco para manter a senha atual e só mudar a opção abaixo.">
          {(id) => (
            <div className="password-field">
              <input id={id} className="input mono" type={type} value={password} onChange={(event) => setPassword(event.target.value)} minLength={8} maxLength={128} autoComplete="new-password" spellCheck={false} />
              <IconButton label={visible ? "Ocultar senha" : "Mostrar senha"} icon={visible ? EyeOff : Eye} onClick={() => setVisible((value) => !value)} />
              <IconButton label="Gerar senha forte" icon={Sparkles} onClick={generate} />
            </div>
          )}
        </Field>
        <Field label="Confirmação de senha" error={mismatch ? "A confirmação não confere." : undefined}>
          <input className="input mono" type={type} value={confirmation} onChange={(event) => setConfirmation(event.target.value)} maxLength={128} autoComplete="new-password" required={Boolean(password)} spellCheck={false} />
        </Field>
        <StrengthMeter value={password} />
        <div className="callout info"><Lightbulb size={18} aria-hidden="true" /><div>Use pelo menos 8 caracteres. Evite sequências (123…), datas e palavras óbvias como “senha”. Misture letras maiúsculas e minúsculas, números e símbolos, ou use uma frase longa.</div></div>
        <label className="check-card">
          <input type="checkbox" checked={changeOnLogin} onChange={(event) => setChangeOnLogin(event.target.checked)} />
          <span><strong>Alterar senha ao logar</strong><small>No próximo acesso, a pessoa precisa criar a própria senha antes de usar o sistema.</small></span>
        </label>
      </form>
    </Dialog>
  );
}

// Perfil da pessoa no grupo. As ferramentas de cada perfil ficam em Gestão > Perfis e permissões.
export const ROLE_OPTIONS = [
  ["accountant", "Contador", "contador", "Carteira, produção contábil, avisos, solicitações e rotinas."],
  ["team-lead", "Contador-líder", "lider", "Tudo do contador, mais a equipe e os relatórios do grupo."],
  ["finance-director", "Diretor financeiro", "diretor", "Licitações, alertas de licitações, contratos e calculadoras de licitação."],
];
export const roleKey = (person) => (person.role === "team-lead" ? "lider" : person.role === "finance-director" ? "diretor" : "contador");

function ProfileChoice({ group, groups, person, onClose, onDone }) {
  const toast = useToast();
  const current = person.role ?? "accountant";
  const [role, setRole] = useState(current);
  // Sair da Diretoria exige escolher o grupo de trabalho de destino.
  const teams = (groups ?? []).filter((item) => !item.directorate);
  const leaving = group.directorate && role !== "finance-director";
  const [destination, setDestination] = useState(teams[0]?.id ?? "");
  const [title, setTitle] = useState(person.job_title ?? "");
  const [busy, setBusy] = useState(false);
  const titleChanged = title.trim() !== (person.job_title ?? "");
  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    try {
      if (titleChanged) await change({ operation: "set-job-title", group_id: group.id, username: person.username, job_title: title.trim() });
      if (role !== current) {
        await change({ operation: "set-role", group_id: group.id, username: person.username, role,
          ...(leaving ? { destination_group_id: destination } : {}) });
      }
      toast(`Perfil e cargo de ${displayName(person.name)} atualizados.`);
      onDone();
    } catch (failure) {
      toast(failure.message, "error");
      setBusy(false);
    }
  };
  return (
    <Dialog title={`Perfil e cargo · ${displayName(person.name)}`} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" type="submit" form="profile-form" icon={IdCard} loading={busy} disabled={role === current && !titleChanged}>Salvar</Button></>}>
      <form id="profile-form" className="stack" onSubmit={submit}>
        <Field label="Cargo" hint="Aparece no organograma. Ex.: Contador sênior, Analista fiscal, Diretor financeiro. Não muda o acesso.">
          <input className="input" value={title} onChange={(event) => setTitle(event.target.value)} maxLength={80} placeholder="Cargo ou função" />
        </Field>
        <div className="stack" role="radiogroup" aria-label="Perfil de acesso" style={{ gap: 8 }}>
          <span className="overline">Perfil de acesso</span>
          {ROLE_OPTIONS.map(([key, label, , summary]) => (
            <label key={key} className="check-card">
              <input type="radio" name="profile" checked={role === key} onChange={() => setRole(key)} />
              <span><strong>{label}</strong><small>{summary}</small></span>
            </label>
          ))}
        </div>
        {leaving && (
          <Field label="Grupo de trabalho" hint="Ao deixar a diretoria, a pessoa entra neste grupo, sem carteira, e passa a aparecer nele.">
            <select className="select" required value={destination} onChange={(event) => setDestination(event.target.value)}>
              {teams.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </Field>
        )}
        {!group.directorate && role === "finance-director" && current !== "finance-director" && (
          <Callout tone="info">A pessoa sai de {group.name} e vai para a Diretoria. As carteiras dela neste grupo são encerradas.</Callout>
        )}
        <p className="subtle" style={{ fontSize: 13 }}>
          As funções de cada perfil e os ajustes por pessoa ficam em <Link to={`/gestao/permissoes?pessoa=${person.username}`}>Perfis e permissões</Link>.
          {person.exceptions > 0 && ` ${displayName(person.name)} tem ${person.exceptions} ${person.exceptions === 1 ? "ajuste próprio, que continua valendo" : "ajustes próprios, que continuam valendo"}.`}
        </p>
      </form>
    </Dialog>
  );
}

function RemoveAccount({ group, person, onClose, onDone }) {
  const toast = useToast();
  const [typed, setTyped] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      await change({ operation: "delete-account", group_id: group.id, username: person.username, admin_password: password });
      toast(`${displayName(person.name)} excluído(a). O login ${person.username} pode ser cadastrado de novo.`);
      onDone();
    } catch (failure) {
      setError(failure.message);
      setPassword("");
      setBusy(false);
    }
  };
  const ready = typed.trim().toLowerCase() === person.username && password.length > 0;
  return (
    <Dialog title="Excluir conta definitivamente?" onClose={onClose}
      footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="danger" icon={Trash2} loading={busy} disabled={!ready} onClick={submit}>Excluir para sempre</Button></>}>
      <div className="stack">
        {error && <div className="callout danger" role="alert">{error}</div>}
        <p>A conta de <strong>{displayName(person.name)}</strong> e os dados dela são apagados: carteira atribuída, anotações, avisos publicados, solicitações, alertas, canais de notificação e o histórico de ações dela. Não dá para desfazer, a não ser restaurando uma cópia de segurança anterior.</p>
        <Field label={`Digite ${person.username} para confirmar`}>
          <input className="input mono" value={typed} onChange={(event) => setTyped(event.target.value)} autoFocus autoComplete="off" spellCheck={false} />
        </Field>
        <Field label="Sua senha de administrador">
          <input className="input" type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" onKeyDown={(event) => { if (event.key === "Enter" && ready && !busy) submit(); }} />
        </Field>
      </div>
    </Dialog>
  );
}

export default function People() {
  const toast = useToast();
  const { groups } = useGroups();
  const [selected, select] = useSelectedGroup(groups);
  const group = groups?.find((item) => item.id === selected);
  const directory = useLoad(() => (selected ? api(`/api/gestao?group_id=${selected}`) : new Promise(() => {})), [selected]);
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const [removing, setRemoving] = useState(null);
  const [assigning, setAssigning] = useState(null);
  const [access, setAccess] = useState(null);
  const [confirm, setConfirm] = useState(null);
  const [profiling, setProfiling] = useState(null);
  const [moving, setMoving] = useState(null);
  const [handing, setHanding] = useState(null);
  const data = directory.data;

  const names = useMemo(() => {
    const map = new Map();
    for (const city of data?.municipalities ?? []) map.set(`${city.ibge}:`, city.name);
    for (const entity of data?.entities ?? []) map.set(`${entity.ibge}:${entity.cnpj}`, entity.name);
    return map;
  }, [data]);

  const people = (data?.users ?? []).filter((person) => !query.trim() || `${person.name} ${person.username}`.toLowerCase().includes(query.trim().toLowerCase()));

  const run = async (body, message) => {
    try {
      await change(body);
      toast(message);
      setConfirm(null);
      directory.reload();
    } catch (failure) {
      toast(failure.message, "error");
    }
  };

  if (groups && groups.length === 0) {
    return (
      <div className="page">
        <header className="page-head"><div><h1>Pessoas e acessos</h1></div></header>
        <Card><Empty title="Crie o primeiro grupo" action={<Link className="btn primary" to="/gestao/mapa"><Plus size={18} aria-hidden="true" /> Criar no Mapa de grupos</Link>}>As pessoas são cadastradas dentro de um grupo de trabalho.</Empty></Card>
      </div>
    );
  }

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <p className="overline">Administração</p>
          <h1>Pessoas e acessos</h1>
          <p>Cadastre contadores, líderes e a diretoria, defina o perfil de cada pessoa e distribua as carteiras de clientes de cada grupo.</p>
        </div>
        <Button variant="primary" icon={UserPlus} disabled={!group} onClick={() => setCreating(true)}>Nova pessoa</Button>
      </header>

      <div className="spread" style={{ alignItems: "flex-end" }}>
        <GroupPicker groups={groups} value={selected} onChange={select} />
        <div className="input-icon" style={{ width: "min(360px, 100%)" }}>
          <Search size={18} aria-hidden="true" />
          <input className="input" type="search" placeholder="Buscar por nome ou login" value={query} onChange={(event) => setQuery(event.target.value)} aria-label="Buscar pessoa" />
        </div>
      </div>

      {directory.loading || !data ? <LoadingCard lines={6} /> : directory.error ? <Card><Empty title="Não foi possível carregar">{directory.error.message}</Empty></Card> : people.length === 0 ? (
        <Card><Empty title={data.users.length ? "Ninguém corresponde à busca" : "Grupo sem pessoas"} action={!data.users.length && <Button variant="primary" icon={UserPlus} onClick={() => setCreating(true)}>Cadastrar a primeira</Button>} /></Card>
      ) : (
        <div className="grid grid-auto enter">
          {people.map((person) => {
            const assignments = data.assignments.filter((item) => item.username === person.username);
            const role = roleKey(person);
            return (
              <article key={person.username} className="card client-card" style={person.enabled ? undefined : { opacity: .7 }}>
                <header>
                  <span className={`avatar ${role === "lider" ? "" : "plum"}`} aria-hidden="true">{initials(person.name)}</span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <h3>{displayName(person.name)}</h3>
                    {person.job_title && <p className="subtle" style={{ fontSize: 13.5, marginTop: 2 }}>{person.job_title}</p>}
                    <div className="row" style={{ gap: 8, marginTop: 4 }}>
                      <span className="subtle mono">{person.username}</span>
                      {person.enabled ? <Badge tone={role}>{ROLE_OPTIONS.find(([, , tone]) => tone === role)[1].replace("Contador-líder", "Líder")}</Badge> : <Badge tone="neutral">Desativada</Badge>}
                      {person.enabled && person.exceptions > 0 && <Badge tone="info" plain>{person.exceptions === 1 ? "1 ajuste" : `${person.exceptions} ajustes`}</Badge>}
                      {person.enabled && person.change_on_login && <Badge tone="warning">Troca no próximo acesso</Badge>}
                    </div>
                  </div>
                  <div className="card-tools">
                    {person.enabled ? (
                      <>
                        <IconButton label={`Senha e acesso de ${displayName(person.name)}`} icon={KeyRound} onClick={() => setAccess(person)} />
                        <IconButton label={`Desativar ${displayName(person.name)}`} icon={Ban} onClick={() => setConfirm(person)} />
                      </>
                    ) : (
                      <IconButton label={`Excluir ${displayName(person.name)} definitivamente`} icon={Trash2} className="danger" onClick={() => setRemoving(person)} />
                    )}
                  </div>
                </header>
                {assignments.length === 0 ? (
                  <p className="subtle" style={{ fontSize: 14 }}>{!person.enabled ? "Conta sem acesso. Use a lixeira para excluir a conta e os dados dela."
                    : group.directorate ? "Acompanha as licitações de todos os clientes da empresa. A carteira própria dele está vazia." : "Sem carteira atribuída."}</p>
                ) : (
                  <ul className="entity-list">
                    {assignments.map((item) => (
                      <li key={item.id}>
                        <Briefcase size={16} aria-hidden="true" className="subtle" />
                        <div><strong>{names.get(`${item.ibge}:${item.cnpj ?? ""}`) ?? item.ibge}</strong><span className="subtle">{item.cnpj ? formatCnpj(item.cnpj) : "Município inteiro"}</span></div>
                        <IconButton label="Revogar atribuição" icon={Trash2} onClick={() => run({ operation: "revoke", group_id: group.id, assignment_id: item.id }, "Atribuição revogada.")} />
                      </li>
                    ))}
                  </ul>
                )}
                {person.enabled && (
                  <div className="row" style={{ marginTop: "auto" }}>
                    {!group.directorate && <Button size="sm" variant="secondary" icon={Link2} onClick={() => setAssigning(person)}>Atribuir cliente</Button>}
                    <Button size="sm" variant="ghost" icon={IdCard} onClick={() => setProfiling(person)}>Perfil e cargo</Button>
                    <Link className="btn ghost sm" to={`/gestao/permissoes?pessoa=${person.username}`}><SlidersHorizontal size={16} aria-hidden="true" /> Permissões</Link>
                    {!group.directorate && <Button size="sm" variant="ghost" icon={ArrowRightLeft} onClick={() => setMoving(person)}>Mudar de grupo</Button>}
                    {!group.directorate && assignments.length > 0 && <Button size="sm" variant="ghost" icon={Handshake} onClick={() => setHanding(person)}>Passar carteira</Button>}
                  </div>
                )}
                {!person.enabled && !group.directorate && assignments.length > 0 && (
                  <div className="row" style={{ marginTop: "auto" }}>
                    <Button size="sm" variant="secondary" icon={Handshake} onClick={() => setHanding(person)}>Passar carteira</Button>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {creating && group && <NewPerson group={group} onClose={() => setCreating(false)} onDone={() => { setCreating(false); directory.reload(); }} />}
      {assigning && <Assign group={group} directory={data} person={assigning} onClose={() => setAssigning(null)} onDone={() => { setAssigning(null); directory.reload(); }} />}
      {profiling && <ProfileChoice group={group} groups={groups} person={profiling} onClose={() => setProfiling(null)} onDone={() => { setProfiling(null); directory.reload(); }} />}
      {moving && <MoveMember group={group} groups={groups} person={moving} directory={data} onClose={() => setMoving(null)} onDone={() => { setMoving(null); directory.reload(); }} />}
      {handing && <TransferPortfolio group={group} person={handing} directory={data} onClose={() => setHanding(null)} onDone={() => { setHanding(null); directory.reload(); }} />}
      {access && <Access group={group} person={access} onClose={() => setAccess(null)} onDone={() => { setAccess(null); directory.reload(); }} />}
      {removing && <RemoveAccount group={group} person={removing} onClose={() => setRemoving(null)} onDone={() => { setRemoving(null); directory.reload(); }} />}
      {confirm && (
        <Dialog title="Desativar conta?" onClose={() => setConfirm(null)}
          footer={<><Button onClick={() => setConfirm(null)}>Cancelar</Button><Button variant="danger" icon={Ban} onClick={() => run({ operation: "disable-account", group_id: group.id, username: confirm.username }, "Conta desativada e sessões encerradas.")}>Desativar</Button></>}>
          <p><strong>{displayName(confirm.name)}</strong> perde o acesso imediatamente e as sessões abertas são encerradas. O histórico fica preservado na auditoria.</p>
        </Dialog>
      )}
    </div>
  );
}
