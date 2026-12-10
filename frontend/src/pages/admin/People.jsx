import { useMemo, useState } from "react";
import { Ban, Briefcase, Crown, Link2, Plus, Search, Trash2, UserPlus } from "lucide-react";
import { api } from "../../api.js";
import { Link } from "../../router.jsx";
import {
  Badge, Button, Card, Dialog, Empty, Field, IconButton, LoadingCard, displayName, formatCnpj, initials, useLoad, useToast,
} from "../../components/ui.jsx";
import { GroupPicker, change, useGroups, useSelectedGroup } from "./shared.jsx";

function NewPerson({ group, onClose, onDone }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async (event) => {
    event.preventDefault();
    const form = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    setError("");
    try {
      await change({ operation: "create-account", group_id: group.id, username: form.username, name: form.name, password: form.password, role: form.role });
      toast(`${form.name} cadastrado em ${group.name}.`);
      onDone();
    } catch (failure) {
      setError(failure.message);
      setBusy(false);
    }
  };
  return (
    <Dialog title={`Nova pessoa · ${group.name}`} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" type="submit" form="person-form" icon={UserPlus} loading={busy}>Cadastrar</Button></>}>
      <form id="person-form" className="stack" onSubmit={submit}>
        {error && <div className="callout danger" role="alert">{error}</div>}
        <Field label="Nome completo"><input className="input" name="name" required maxLength={100} autoFocus /></Field>
        <div className="form-grid">
          <Field label="Usuário" hint="Minúsculas, números, ponto ou hífen"><input className="input" name="username" required minLength={3} maxLength={64} pattern="[a-z0-9][a-z0-9._\-]{2,63}" autoCapitalize="none" spellCheck={false} placeholder="nome.sobrenome" /></Field>
          <Field label="Papel">
            <select className="select" name="role" defaultValue="accountant">
              <option value="accountant">Contador</option>
              <option value="team-lead">Contador-líder</option>
            </select>
          </Field>
        </div>
        <Field label="Senha inicial" hint="Mínimo de 15 caracteres. Entregue por um canal seguro."><input className="input" name="password" type="password" required minLength={15} maxLength={128} autoComplete="new-password" /></Field>
      </form>
    </Dialog>
  );
}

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

export default function People() {
  const toast = useToast();
  const { groups } = useGroups();
  const [selected, select] = useSelectedGroup(groups);
  const group = groups?.find((item) => item.id === selected);
  const directory = useLoad(() => (selected ? api(`/api/gestao?group_id=${selected}`) : new Promise(() => {})), [selected]);
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const [assigning, setAssigning] = useState(null);
  const [confirm, setConfirm] = useState(null);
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
        <Card><Empty title="Crie o primeiro grupo" action={<Link className="btn primary" to="/gestao/estrutura"><Plus size={18} aria-hidden="true" /> Criar grupo</Link>}>As pessoas são cadastradas dentro de um grupo de trabalho.</Empty></Card>
      </div>
    );
  }

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <p className="overline">Administração</p>
          <h1>Pessoas e acessos</h1>
          <p>Cadastre contadores e líderes, defina papéis e distribua as carteiras de clientes de cada grupo.</p>
        </div>
        <Button variant="primary" icon={UserPlus} disabled={!group} onClick={() => setCreating(true)}>Nova pessoa</Button>
      </header>

      <div className="spread" style={{ alignItems: "flex-end" }}>
        <GroupPicker groups={groups} value={selected} onChange={select} />
        <div className="input-icon" style={{ width: "min(360px, 100%)" }}>
          <Search size={18} aria-hidden="true" />
          <input className="input" type="search" placeholder="Buscar por nome ou usuário" value={query} onChange={(event) => setQuery(event.target.value)} aria-label="Buscar pessoa" />
        </div>
      </div>

      {directory.loading || !data ? <LoadingCard lines={6} /> : directory.error ? <Card><Empty title="Não foi possível carregar">{directory.error.message}</Empty></Card> : people.length === 0 ? (
        <Card><Empty title={data.users.length ? "Ninguém corresponde à busca" : "Grupo sem pessoas"} action={!data.users.length && <Button variant="primary" icon={UserPlus} onClick={() => setCreating(true)}>Cadastrar a primeira</Button>} /></Card>
      ) : (
        <div className="grid grid-auto enter">
          {people.map((person) => {
            const assignments = data.assignments.filter((item) => item.username === person.username);
            const lead = person.role === "team-lead";
            return (
              <article key={person.username} className="card client-card" style={person.enabled ? undefined : { opacity: .7 }}>
                <header>
                  <span className={`avatar ${lead ? "" : "plum"}`} aria-hidden="true">{initials(person.name)}</span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <h3>{displayName(person.name)}</h3>
                    <div className="row" style={{ gap: 8, marginTop: 4 }}>
                      <span className="subtle mono">{person.username}</span>
                      {person.enabled ? <Badge tone={lead ? "lider" : "contador"}>{lead ? "Líder" : "Contador"}</Badge> : <Badge tone="neutral">Desativada</Badge>}
                    </div>
                  </div>
                </header>
                {assignments.length === 0 ? (
                  <p className="subtle" style={{ fontSize: 14 }}>{person.enabled ? "Sem carteira atribuída." : "Conta sem acesso."}</p>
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
                    <Button size="sm" variant="secondary" icon={Link2} onClick={() => setAssigning(person)}>Atribuir cliente</Button>
                    <Button size="sm" variant="ghost" icon={Crown} onClick={() => run({ operation: "set-role", group_id: group.id, username: person.username, role: lead ? "accountant" : "team-lead" }, lead ? "Liderança removida." : `${displayName(person.name)} agora lidera o grupo.`)}>{lead ? "Remover liderança" : "Tornar líder"}</Button>
                    <IconButton label={`Desativar ${displayName(person.name)}`} icon={Ban} onClick={() => setConfirm(person)} />
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {creating && group && <NewPerson group={group} onClose={() => setCreating(false)} onDone={() => { setCreating(false); directory.reload(); }} />}
      {assigning && <Assign group={group} directory={data} person={assigning} onClose={() => setAssigning(null)} onDone={() => { setAssigning(null); directory.reload(); }} />}
      {confirm && (
        <Dialog title="Desativar conta?" onClose={() => setConfirm(null)}
          footer={<><Button onClick={() => setConfirm(null)}>Cancelar</Button><Button variant="danger" icon={Ban} onClick={() => run({ operation: "disable-account", group_id: group.id, username: confirm.username }, "Conta desativada e sessões encerradas.")}>Desativar</Button></>}>
          <p><strong>{displayName(confirm.name)}</strong> perde o acesso imediatamente e as sessões abertas são encerradas. O histórico fica preservado na auditoria.</p>
        </Dialog>
      )}
    </div>
  );
}
