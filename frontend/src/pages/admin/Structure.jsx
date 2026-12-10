import { useState } from "react";
import { Building2, FolderPlus, Landmark, Plus } from "lucide-react";
import { api } from "../../api.js";
import { Button, Card, Dialog, Empty, Field, LoadingCard, formatCnpj, number, useLoad, useToast } from "../../components/ui.jsx";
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

export default function Structure() {
  const toast = useToast();
  const { groups, reload } = useGroups();
  const [selected, select] = useSelectedGroup(groups);
  const group = groups?.find((item) => item.id === selected);
  const directory = useLoad(() => (selected ? api(`/api/gestao?group_id=${selected}`) : new Promise(() => {})), [selected]);
  const [dialog, setDialog] = useState(null);
  const data = directory.data;
  const close = () => setDialog(null);

  const createGroup = async (form) => {
    await change({ operation: "create-group", name: form.name });
    toast(`Grupo ${form.name} criado.`);
    close();
    reload();
  };
  const createCity = async (form) => {
    await change({ operation: "create-municipality", group_id: group.id, name: form.name, ibge: form.ibge });
    toast(`${form.name} cadastrado.`);
    close();
    directory.reload();
  };
  const createEntity = async (form) => {
    await change({ operation: "create-entity", group_id: group.id, name: form.name, ibge: form.ibge, cnpj: form.cnpj.replace(/[.\/\s-]/g, "").toUpperCase() });
    toast(`${form.name} cadastrada.`);
    close();
    directory.reload();
  };

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <p className="overline">Administração</p>
          <h1>Grupos e clientes</h1>
          <p>Cada grupo reúne uma equipe e o seu cadastro de prefeituras e entidades. Um cliente pertence a um grupo por vez.</p>
        </div>
        <Button variant="primary" icon={FolderPlus} onClick={() => setDialog("group")}>Novo grupo</Button>
      </header>

      {groups && groups.length === 0 ? (
        <Card><Empty title="Nenhum grupo criado" action={<Button variant="primary" icon={FolderPlus} onClick={() => setDialog("group")}>Criar o primeiro grupo</Button>}>Comece criando um grupo para cada equipe de contadores.</Empty></Card>
      ) : (
        <>
          <div className="spread" style={{ alignItems: "flex-end" }}>
            <GroupPicker groups={groups} value={selected} onChange={select} />
            <div className="row">
              <Button icon={Landmark} disabled={!group} onClick={() => setDialog("city")}>Novo município</Button>
              <Button icon={Building2} disabled={!data?.municipalities.length} onClick={() => setDialog("entity")}>Nova entidade</Button>
            </div>
          </div>
          {directory.loading || !data ? <LoadingCard lines={6} /> : data.municipalities.length === 0 ? (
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
                    </header>
                    {entities.length ? (
                      <ul className="entity-list">
                        {entities.map((entity) => (
                          <li key={entity.cnpj}><Building2 size={16} aria-hidden="true" className="subtle" /><div><strong>{entity.name}</strong><span className="subtle mono">{formatCnpj(entity.cnpj)}</span></div></li>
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

      {dialog === "group" && (
        <FormDialog title="Novo grupo" submitLabel="Criar grupo" onClose={close} onSubmit={createGroup}>
          <Field label="Nome do grupo" hint="Ex.: Equipe Litoral, Grupo Vale do Paraíba"><input className="input" name="name" required maxLength={100} autoFocus /></Field>
        </FormDialog>
      )}
      {dialog === "city" && (
        <FormDialog title={`Novo município · ${group.name}`} submitLabel="Cadastrar" onClose={close} onSubmit={createCity}>
          <div className="form-grid">
            <Field label="Código IBGE" hint="7 dígitos"><input className="input num" name="ibge" required pattern="[0-9]{7}" inputMode="numeric" maxLength={7} autoFocus /></Field>
            <Field label="Nome do município"><input className="input" name="name" required maxLength={100} /></Field>
          </div>
        </FormDialog>
      )}
      {dialog === "entity" && (
        <FormDialog title={`Nova entidade · ${group.name}`} submitLabel="Cadastrar" onClose={close} onSubmit={createEntity}>
          <Field label="Município">
            <select className="select" name="ibge" required>{data.municipalities.map((city) => <option key={city.ibge} value={city.ibge}>{city.name}</option>)}</select>
          </Field>
          <div className="form-grid">
            <Field label="CNPJ"><input className="input num" name="cnpj" required maxLength={18} inputMode="numeric" autoFocus /></Field>
            <Field label="Nome da entidade"><input className="input" name="name" required maxLength={100} placeholder="Ex.: Câmara Municipal" /></Field>
          </div>
        </FormDialog>
      )}
    </div>
  );
}
