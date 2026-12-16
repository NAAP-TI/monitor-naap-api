import { useMemo, useState } from "react";
import { Archive, ArchiveRestore, Building2, Landmark, Network, Plus, Trash2 } from "lucide-react";
import { Link } from "../../router.jsx";
import { api } from "../../api.js";
import {
  Badge, Button, Callout, Card, Dialog, Empty, Field, IconButton, LoadingCard, Skeleton, displayName, formatCnpj, formatDate,
  formatDateTime, number, useLoad, useToast,
} from "../../components/ui.jsx";
import { CnpjField, MunicipalityPicker, cityLabel, cnpjMismatch, useMunicipios } from "../../components/ClientFields.jsx";
import { GroupPicker, change, useGroups, useSelectedGroup } from "./shared.jsx";

function FormDialog({ title, submitLabel, onClose, onSubmit, children }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await onSubmit(Object.fromEntries(new FormData(event.currentTarget)));
    } catch (failure) {
      setError(failure.message);
      setBusy(false);
    }
  };
  return (
    <Dialog title={title} onClose={onClose}
      footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" type="submit" form="structure-form" loading={busy} icon={Plus}>{submitLabel}</Button></>}>
      <form id="structure-form" className="stack" onSubmit={submit}>
        {error && <div className="callout danger" role="alert">{error}</div>}
        {children}
      </form>
    </Dialog>
  );
}

function CityDialog({ group, onClose, onSubmit }) {
  const [city, setCity] = useState(null);
  return (
    <FormDialog title={`Novo município · ${group.name}`} submitLabel="Cadastrar" onClose={onClose}
      onSubmit={() => {
        if (!city) return Promise.reject(new Error("Escolha o município na lista."));
        return onSubmit(city);
      }}>
      <MunicipalityPicker value={city} onChange={setCity} autoFocus />
    </FormDialog>
  );
}

function EntityDialog({ group, cities, onClose, onSubmit }) {
  const official = useMunicipios();
  const allowed = useMemo(() => cities.map((item) => item.ibge), [cities]);
  const [city, setCity] = useState(null);
  const [cnpj, setCnpj] = useState(null);
  const [name, setName] = useState("");
  const found = (result) => {
    setCnpj(result);
    if (!result) return;
    const seat = result.municipalities.find((item) => allowed.includes(item.ibge));
    if (!city && seat && official) setCity(official.find((item) => item.ibge === seat.ibge) ?? null);
    if (!name) setName(result.name.slice(0, 100));
  };
  return (
    <FormDialog title={`Nova entidade · ${group.name}`} submitLabel="Cadastrar" onClose={onClose}
      onSubmit={(form) => {
        if (!city) return Promise.reject(new Error("Escolha o município da entidade."));
        if (cnpjMismatch(cnpj, city)) return Promise.reject(new Error(`O CNPJ informado não é de ${cityLabel(city)}.`));
        return onSubmit({ ...form, ibge: city.ibge, name });
      }}>
      <MunicipalityPicker label="Município (do grupo)" value={city} onChange={setCity} only={allowed} />
      <CnpjField city={city} onResult={found} autoFocus />
      <Field label="Nome da entidade" hint="Preenchido com a razão social; pode trocar por um nome mais curto.">
        <input className="input" name="name" required maxLength={100} value={name} onChange={(event) => setName(event.target.value)} placeholder="Ex.: Câmara Municipal" />
      </Field>
    </FormDialog>
  );
}


const plural = (count, one, many) => `${number.format(count)} ${count === 1 ? one : many}`;

function impactQuery(group, client) {
  const params = new URLSearchParams({ group_id: group.id, ibge: client.ibge });
  if (client.cnpj) params.set("cnpj", client.cnpj);
  return `/api/gestao/clientes/impacto?${params}`;
}

function PeopleList({ people, empty }) {
  if (!people.length) return <p className="subtle" style={{ fontSize: 14 }}>{empty}</p>;
  return (
    <ul className="impact-people">
      {people.map((person) => (
        <li key={`${person.username}:${person.scope}`}>
          <strong>{displayName(person.name)}</strong>
          <span className="subtle">{person.scope === "municipality" ? "município inteiro" : "esta entidade"}{person.enabled ? "" : " · conta desativada"}</span>
        </li>
      ))}
    </ul>
  );
}

/** Arquivar, reativar ou excluir definitivamente um município ou entidade, sempre mostrando o impacto antes. */
function ClientAction({ group, client, mode, onClose, onDone }) {
  const toast = useToast();
  const impact = useLoad(() => api(impactQuery(group, client)), [group.id, client.ibge, client.cnpj]);
  const [typed, setTyped] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const data = impact.data;
  const isCity = !client.cnpj;
  const label = isCity ? "município" : "entidade";
  const normalize = (value) => value.trim().replace(/\s+/g, " ").toLocaleLowerCase("pt-BR");
  const ready = mode !== "delete" || (data && normalize(typed) === normalize(data.name) && password.length > 0);

  const submit = async () => {
    if (!ready || busy) return;
    setBusy(true);
    setError("");
    const body = { operation: `${mode}-client`, group_id: group.id, ibge: client.ibge, cnpj: client.cnpj ?? null };
    try {
      if (mode === "delete") Object.assign(body, { confirm_name: typed, admin_password: password });
      await change(body);
      toast({
        archive: `${data?.name ?? client.name} arquivado. Saiu das carteiras e do monitor.`,
        restore: `${data?.name ?? client.name} reativado.`,
        delete: `${data?.name ?? client.name} excluído definitivamente.`,
      }[mode]);
      onDone();
    } catch (failure) {
      setError(failure.message);
      setPassword("");
      setBusy(false);
    }
  };

  const titles = {
    archive: `Arquivar ${label}?`,
    restore: `Reativar ${label}?`,
    delete: `Excluir ${label} definitivamente?`,
  };
  const actions = {
    archive: <Button variant="primary" icon={Archive} loading={busy} disabled={!data} onClick={submit}>Arquivar</Button>,
    restore: <Button variant="primary" icon={ArchiveRestore} loading={busy} disabled={!data} onClick={submit}>Reativar</Button>,
    delete: <Button variant="danger" icon={Trash2} loading={busy} disabled={!ready} onClick={submit}>Excluir para sempre</Button>,
  };
  const kept = data && [
    data.notes && plural(data.notes, "anotação", "anotações"),
    data.balances && plural(data.balances, "análise de balanço", "análises de balanço"),
    data.alerts && plural(data.alerts, "alerta no sino", "alertas no sino"),
  ].filter(Boolean);
  const entities = data?.entities ?? [];

  return (
    <Dialog title={titles[mode]} onClose={onClose} footer={<><Button onClick={onClose}>Cancelar</Button>{actions[mode]}</>}>
      <div className="stack">
        {error && <div className="callout danger" role="alert">{error}</div>}
        {impact.error ? <Callout tone="danger">{impact.error.message}</Callout> : !data ? (
          <div className="stack"><Skeleton height={18} width="70%" /><Skeleton height={48} /><Skeleton height={18} width="50%" /></div>
        ) : mode === "archive" ? (
          <>
            <p><strong>{data.name}</strong>{isCity && entities.length ? ` e ${plural(entities.length, "entidade", "entidades")}` : ""} {isCity && entities.length ? "saem" : "sai"} das carteiras e deixam de ser consultados no monitor PNCP. Nada é apagado: dá para reativar quando quiser.</p>
            <div>
              <p className="overline" style={{ marginBottom: 8 }}>Sai da carteira de</p>
              <PeopleList people={data.people} empty="Ninguém atende este cliente agora." />
              {!isCity && data.people.some((person) => person.scope === "municipality") && (
                <p className="subtle" style={{ fontSize: 13, marginTop: 8 }}>Quem atende o município inteiro continua com {data.city}, só sem esta entidade.</p>
              )}
            </div>
            <Callout tone="info">Fica guardado para consulta e para a reativação: {kept.length ? kept.join(", ") : "o histórico de atribuições"}{kept.length ? " e o histórico de atribuições" : ""}. Ao reativar, o cliente volta para quem atendia agora.</Callout>
          </>
        ) : mode === "restore" ? (
          <>
            <p><strong>{data.name}</strong>{isCity && entities.some((item) => item.archived_at === data.archived_at) ? " e as entidades arquivadas junto com ele" : ""} volta para o monitor PNCP e para as carteiras abaixo. Arquivado em {formatDateTime(data.archived_at)}.</p>
            <div>
              <p className="overline" style={{ marginBottom: 8 }}>Volta para a carteira de</p>
              <PeopleList people={data.people} empty="Ninguém atendia quando foi arquivado. Atribua em Pessoas e acessos." />
            </div>
          </>
        ) : (
          <>
            <Callout tone="danger">Não dá para desfazer. Some do cadastro e do histórico das carteiras, sem volta pela tela.</Callout>
            <div>
              <p className="overline" style={{ marginBottom: 8 }}>Será apagado</p>
              <ul className="impact-list">
                <li>Cadastro de <strong>{data.name}</strong>{isCity && entities.length ? ` e ${plural(entities.length, "entidade", "entidades")} (${entities.map((item) => item.name).join(", ")})` : ""}</li>
                {data.assignment_history > 0 && <li>{plural(data.assignment_history, "registro", "registros")} de atribuição (quem atendeu e quando)</li>}
                {data.notes > 0 && <li>{plural(data.notes, "anotação", "anotações")} da carteira</li>}
                {data.balances > 0 && <li>{plural(data.balances, "análise de balanço", "análises de balanço")}, com os arquivos enviados</li>}
                {data.alerts > 0 && <li>{plural(data.alerts, "alerta", "alertas")} no sino de quem atendia</li>}
              </ul>
              <p className="subtle" style={{ fontSize: 13, marginTop: 8 }}>Rotinas e checklists não são ligados a clientes e não mudam. A exclusão fica registrada na auditoria.</p>
            </div>
            <Callout tone="warning">
              {data.backups
                ? <>Os {plural(data.backups, "backup guardado", "backups guardados")} (o último em {formatDateTime(data.last_backup_at)}) continuam com este cliente. Restaurar um deles traz o cliente de volta, junto com todo o sistema daquele momento.</>
                : <>Não há backup guardado. Se quiser um ponto de retorno, gere um em <Link to="/gestao/backup">Backup e restauração</Link> antes de excluir.</>}
            </Callout>
            <Field label={`Digite ${data.name} para confirmar`}>
              <input className="input" value={typed} onChange={(event) => setTyped(event.target.value)} autoFocus autoComplete="off" spellCheck={false} />
            </Field>
            <Field label="Sua senha de administrador">
              <input className="input" type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" onKeyDown={(event) => { if (event.key === "Enter") submit(); }} />
            </Field>
          </>
        )}
      </div>
    </Dialog>
  );
}

function ArchivedList({ data, onAction }) {
  const cities = data.archived?.municipalities ?? [];
  const entities = data.archived?.entities ?? [];
  if (!cities.length && !entities.length) {
    return <Card><Empty title="Nenhum cliente arquivado">Quando um contador deixar de atender um município ou entidade, arquive-o em Ativos. Ele sai das carteiras e do monitor, e o histórico fica guardado aqui.</Empty></Card>;
  }
  const tools = (client, name) => (
    <div className="row" style={{ gap: 8 }}>
      <Button size="sm" variant="secondary" icon={ArchiveRestore} onClick={() => onAction("restore", client)}>Reativar</Button>
      <IconButton label={`Excluir ${name} definitivamente`} icon={Trash2} className="danger" onClick={() => onAction("delete", client)} />
    </div>
  );
  return (
    <div className="stack">
      <Callout tone="info">Arquivados não aparecem nas carteiras nem geram alertas. Reative para devolver a quem atendia, ou exclua definitivamente.</Callout>
      <div className="grid grid-auto enter">
        {cities.map((city) => (
          <article key={city.ibge} className="card client-card archived">
            <header>
              <span className="client-seal" aria-hidden="true"><Landmark size={22} /></span>
              <div style={{ flex: 1 }}>
                <h3>{city.name}</h3>
                <p className="subtle" style={{ fontSize: 13, marginTop: 4 }}><span className="mono">IBGE {city.ibge}</span> · arquivado em {formatDate(city.archived_at)}</p>
              </div>
              <Badge tone="neutral">Arquivado</Badge>
            </header>
            {tools({ ibge: city.ibge, cnpj: null, name: city.name }, city.name)}
          </article>
        ))}
        {entities.map((entity) => (
          <article key={entity.cnpj} className="card client-card archived">
            <header>
              <span className="client-seal" aria-hidden="true"><Building2 size={22} /></span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <h3>{entity.name}</h3>
                <p className="subtle" style={{ fontSize: 13, marginTop: 4 }}>{entity.city} · <span className="mono">{formatCnpj(entity.cnpj)}</span> · arquivada em {formatDate(entity.archived_at)}</p>
              </div>
              <Badge tone="neutral">Arquivada</Badge>
            </header>
            {tools({ ibge: entity.ibge, cnpj: entity.cnpj, name: entity.name }, entity.name)}
          </article>
        ))}
      </div>
    </div>
  );
}

export default function Structure() {
  const toast = useToast();
  // Clientes só nos grupos de trabalho; a Diretoria não tem carteira.
  const { groups: all } = useGroups();
  const groups = all?.filter((item) => !item.directorate);
  const [selected, select] = useSelectedGroup(groups);
  const group = groups?.find((item) => item.id === selected);
  const directory = useLoad(() => (selected ? api(`/api/gestao?group_id=${selected}`) : new Promise(() => {})), [selected]);
  const [dialog, setDialog] = useState(null);
  const [view, setView] = useState("active");
  const [action, setAction] = useState(null);
  const data = directory.data;
  const close = () => setDialog(null);
  const archivedCount = (data?.archived?.municipalities.length ?? 0) + (data?.archived?.entities.length ?? 0);

  const createCity = async (city) => {
    await change({ operation: "create-municipality", group_id: group.id, name: city.name, ibge: city.ibge });
    toast(`${city.name} cadastrado.`);
    close();
    directory.reload();
  };
  const createEntity = async (form) => {
    await change({ operation: "create-entity", group_id: group.id, name: form.name.trim(), ibge: form.ibge, cnpj: form.cnpj.replace(/[.\/\s-]/g, "").toUpperCase() });
    toast(`${form.name} cadastrada.`);
    close();
    directory.reload();
  };

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <p className="overline">Administração</p>
          <h1>Clientes</h1>
          <p>Prefeituras e entidades atendidas por cada grupo, com código IBGE e CNPJ conferidos. Um cliente pertence a um grupo por vez. Quem deixou de ser atendido é arquivado e, se preciso, excluído depois. Grupos e pessoas são criados no Mapa de grupos.</p>
        </div>
      </header>

      {groups && groups.length === 0 ? (
        <Card><Empty title="Nenhum grupo criado" action={<Link className="btn primary" to="/gestao/mapa"><Network size={18} aria-hidden="true" /> Ir para o Mapa de grupos</Link>}>Os clientes são cadastrados dentro de um grupo. Crie os grupos no Mapa de grupos.</Empty></Card>
      ) : (
        <>
          <div className="spread" style={{ alignItems: "flex-end" }}>
            <div className="row" style={{ alignItems: "flex-end" }}>
              <GroupPicker groups={groups} value={selected} onChange={select} />
              <div className="segmented" role="group" aria-label="Situação dos clientes">
                <button type="button" aria-pressed={view === "active"} onClick={() => setView("active")}>Ativos</button>
                <button type="button" aria-pressed={view === "archived"} onClick={() => setView("archived")}>Arquivados{archivedCount ? ` (${number.format(archivedCount)})` : ""}</button>
              </div>
            </div>
            <div className="row">
              <Button icon={Landmark} disabled={!group} onClick={() => setDialog("city")}>Novo município</Button>
              <Button icon={Building2} disabled={!data?.municipalities.length} onClick={() => setDialog("entity")}>Nova entidade</Button>
            </div>
          </div>
          {directory.loading || !data ? <LoadingCard lines={6} /> : view === "archived" ? (
            <ArchivedList data={data} onAction={(mode, client) => setAction({ mode, client })} />
          ) : data.municipalities.length === 0 ? (
            <Card><Empty title="Grupo sem clientes" action={<Button variant="primary" icon={Landmark} onClick={() => setDialog("city")}>Cadastrar município</Button>}>Cadastre os municípios atendidos e, em seguida, as entidades (prefeitura, câmara, fundos, autarquias).</Empty></Card>
          ) : (
            <div className="grid grid-auto enter">
              {data.municipalities.map((city) => {
                const entities = data.entities.filter((entity) => entity.ibge === city.ibge);
                const people = new Set(data.assignments.filter((item) => item.ibge === city.ibge).map((item) => item.username));
                return (
                  <article key={city.ibge} className="card client-card">
                    <header>
                      <span className="client-seal" aria-hidden="true"><Landmark size={22} /></span>
                      <div style={{ flex: 1 }}>
                        <h3>{city.name}</h3>
                        <p className="subtle" style={{ fontSize: 13, marginTop: 4 }}><span className="mono">IBGE {city.ibge}</span> · {number.format(people.size)} {people.size === 1 ? "pessoa atende" : "pessoas atendem"}</p>
                      </div>
                      <IconButton label={`Arquivar ${city.name}`} icon={Archive} onClick={() => setAction({ mode: "archive", client: { ibge: city.ibge, cnpj: null, name: city.name } })} />
                    </header>
                    {entities.length ? (
                      <ul className="entity-list">
                        {entities.map((entity) => (
                          <li key={entity.cnpj}>
                            <Building2 size={16} aria-hidden="true" className="subtle" />
                            <div><strong>{entity.name}</strong><span className="subtle mono">{formatCnpj(entity.cnpj)}</span></div>
                            <IconButton label={`Arquivar ${entity.name}`} icon={Archive} onClick={() => setAction({ mode: "archive", client: { ibge: entity.ibge, cnpj: entity.cnpj, name: entity.name } })} />
                          </li>
                        ))}
                      </ul>
                    ) : <p className="subtle" style={{ fontSize: 14 }}>Nenhuma entidade cadastrada.</p>}
                  </article>
                );
              })}
            </div>
          )}
        </>
      )}

      {dialog === "city" && <CityDialog group={group} onClose={close} onSubmit={createCity} />}
      {dialog === "entity" && <EntityDialog group={group} cities={data.municipalities} onClose={close} onSubmit={createEntity} />}
      {action && group && (
        <ClientAction group={group} client={action.client} mode={action.mode} onClose={() => setAction(null)}
          onDone={() => { setAction(null); directory.reload(); }} />
      )}
    </div>
  );
}
