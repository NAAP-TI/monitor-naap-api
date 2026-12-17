import { useEffect, useMemo, useState } from "react";
import { Archive, BellOff, Building2, ChevronRight, Landmark, NotebookPen, Plus, Search, Trash2 } from "lucide-react";
import { api } from "../api.js";
import { useProfile } from "../App.jsx";
import { clientPath } from "./ClientPanel.jsx";
import { Link } from "../router.jsx";
import { Badge, Button, Card, Dialog, Empty, Field, IconButton, formatCnpj, number, useToast } from "../components/ui.jsx";
import { CnpjField, MunicipalityPicker, cityLabel, cnpjMismatch } from "../components/ClientFields.jsx";

function AddClient({ onClose, onDone, director }) {
  const toast = useToast();
  const [kind, setKind] = useState("municipio");
  const [city, setCity] = useState(null);
  const [cnpj, setCnpj] = useState(null);
  const [entity, setEntity] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [cityError, setCityError] = useState("");

  const found = (result) => {
    setCnpj(result);
    if (!result) return;
    if (!city && result.municipalities.length === 1) {
      const [seat] = result.municipalities;
      setCity({ ibge: seat.ibge, name: seat.name, uf: seat.uf });
    }
    if (!entity) setEntity(result.name.slice(0, 100));
  };

  const submit = async (event) => {
    event.preventDefault();
    if (!city) {
      setCityError("Escolha o município na lista.");
      return;
    }
    if (kind === "entidade" && cnpjMismatch(cnpj, city)) {
      setError(`O CNPJ informado não é de ${cityLabel(city)}.`);
      return;
    }
    const form = Object.fromEntries(new FormData(event.currentTarget));
    const digits = (form.cnpj ?? "").replace(/[^0-9A-Za-z]/g, "").toUpperCase();
    setBusy(true);
    setError("");
    try {
      await api("/api/minhas-carteiras/clientes", {
        method: "POST",
        body: { ibge: city.ibge, city: city.name, ...(kind === "entidade" ? { cnpj: digits, entity: entity.trim() } : {}) },
      });
      toast(kind === "entidade" ? "Entidade adicionada à sua carteira." : `${city.name} adicionado à sua carteira.`);
      onDone();
    } catch (failure) {
      setError(failure.message);
      setBusy(false);
    }
  };

  return (
    <Dialog
      title="Adicionar cliente"
      onClose={onClose}
      footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" type="submit" form="client-form" loading={busy} icon={Plus} disabled={kind === "entidade" && cnpjMismatch(cnpj, city)}>Adicionar à carteira</Button></>}
    >
      <form id="client-form" className="stack" onSubmit={submit}>
        <div className="segmented" role="group" aria-label="Tipo de cliente">
          <button type="button" aria-pressed={kind === "municipio"} onClick={() => setKind("municipio")}>Prefeitura (município inteiro)</button>
          <button type="button" aria-pressed={kind === "entidade"} onClick={() => setKind("entidade")}>Entidade pública</button>
        </div>
        {error && <div className="callout danger" role="alert">{error}</div>}
        <MunicipalityPicker value={city} onChange={(value) => { setCity(value); setCityError(""); }} autoFocus error={cityError} />
        {kind === "entidade" && (
          <>
            <CnpjField city={city} onResult={found} />
            <Field label="Nome da entidade" hint="Preenchido com a razão social; pode trocar por um nome mais curto.">
              <input className="input" name="entity" maxLength={100} value={entity} onChange={(event) => setEntity(event.target.value)} placeholder="Ex.: Fundo Municipal de Saúde" />
            </Field>
          </>
        )}
        <p className="subtle" style={{ fontSize: 13 }}>
          {kind === "municipio"
            ? director ? "Prefeitura: você acompanha as licitações e os contratos de todos os órgãos do município." : "Prefeitura: você passa a acompanhar todas as entidades do município cadastradas no grupo."
            : "Entidade: você acompanha apenas este órgão (câmara, fundo, autarquia, consórcio)."}
        </p>
      </form>
    </Dialog>
  );
}

function NoteDrawer({ target, onClose }) {
  const toast = useToast();
  const [note, setNote] = useState(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const query = target.cnpj ? `?cnpj=${target.cnpj}` : "";
  const path = `/api/perfil/carteiras/${target.ibge}/anotacao${query}`;

  useEffect(() => {
    api(path).then((data) => { setNote(data); setText(data.content); }, (failure) => setError(failure.message));
  }, [path]);

  const save = async () => {
    setBusy(true);
    setError("");
    try {
      const saved = await api(path, { method: "PUT", body: { content: text, revision: note.revision } });
      setNote(saved);
      toast("Anotação salva.");
      onClose();
    } catch (failure) {
      setError(failure.message);
      setBusy(false);
    }
  };

  // Cliente que saiu da carteira: a anotação continua sua, só para leitura (migração 0047).
  const locked = note?.editable === false;

  return (
    <Dialog
      drawer
      title={`Anotações · ${target.name}`}
      onClose={onClose}
      footer={locked ? <Button onClick={onClose}>Fechar</Button> : <><Button onClick={onClose}>Fechar</Button><Button variant="primary" onClick={save} loading={busy} disabled={!note || text === note.content}>Salvar</Button></>}
    >
      <div className="stack">
        <p className="muted" style={{ fontSize: 14 }}>
          {locked
            ? "Este cliente não está mais na sua carteira. A anotação continua sua e só você a vê, mas fica apenas para consulta."
            : "Só você vê estas anotações. Use para contatos, pendências de prestação de contas e combinados com o cliente."}
        </p>
        {error && <div className="callout danger" role="alert">{error}</div>}
        <Field label="Anotação particular" hint={locked ? undefined : `${text.length} de 2.000 caracteres`}>
          <textarea className="textarea" style={{ minHeight: 280 }} value={text} maxLength={2000} disabled={!note} readOnly={locked} onChange={(event) => setText(event.target.value)} autoFocus={!locked} />
        </Field>
      </div>
    </Dialog>
  );
}

export default function Portfolio() {
  const profile = useProfile();
  const toast = useToast();
  const [adding, setAdding] = useState(() => new URLSearchParams(location.search).has("novo"));
  const [note, setNote] = useState(null);
  const [query, setQuery] = useState("");
  const [removing, setRemoving] = useState(null);
  const cities = profile.municipalities;
  // Diretor: carteira própria, além dos clientes da empresa que já acompanha (migração 0041).
  const director = profile.role === "diretor";
  // Cada prefeitura e entidade abre o painel do cliente (migrações 0042 e 0044): situação fiscal e, com
  // Licitações liberada, licitações e contratos.
  // Clientes com alertas de licitação desligados pela pessoa (migração 0043).
  const [mutes, setMutes] = useState([]);
  useEffect(() => { api("/api/carteira/cliente/alertas").then(setMutes, () => setMutes([])); }, []);
  // Anotações de clientes que saíram da carteira (passagem de carteira, mudança de grupo): só leitura.
  const [kept, setKept] = useState([]);
  useEffect(() => { api("/api/perfil/carteiras/anotacoes-guardadas").then(setKept, () => setKept([])); }, [cities]);
  const muted = (ibge, cnpj = null) => mutes.some((item) => item.ibge === ibge && (item.cnpj === null || item.cnpj === cnpj));
  const entities = cities.reduce((sum, city) => sum + city.entities.length, 0);
  const monitored = cities.reduce((sum, city) => sum + city.entities.filter((entity) => entity.monitoring_enabled).length, 0);

  const visible = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return cities;
    return cities.filter((city) => city.name.toLowerCase().includes(term) || city.code.includes(term)
      || city.entities.some((entity) => entity.name.toLowerCase().includes(term) || entity.cnpj.includes(term.replace(/\D/g, "") || "§")));
  }, [cities, query]);

  const release = async () => {
    try {
      await api("/api/minhas-carteiras/clientes/remover", { method: "POST", body: { ibge: removing.ibge, cnpj: removing.cnpj ?? null } });
      toast(`${removing.name} saiu da sua carteira.`);
      setRemoving(null);
      await profile.reload();
    } catch (failure) {
      toast(failure.message, "error");
    }
  };

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <p className="overline">{director ? "Diretoria financeira" : profile.group}</p>
          <h1>Minha carteira</h1>
          {director && <p>Prefeituras e entidades que você quer acompanhar além dos clientes da empresa. Elas entram no seu painel, em Prazos e contratos, na situação fiscal e nos seus alertas. Só você vê esta carteira.</p>}
          <p>{number.format(cities.length)} {cities.length === 1 ? "município" : "municípios"} · {number.format(entities)} {entities === 1 ? "entidade" : "entidades"} · {number.format(monitored)} com monitoramento ativo</p>
        </div>
        <Button variant="primary" icon={Plus} onClick={() => setAdding(true)}>Adicionar cliente</Button>
      </header>

      {cities.length > 0 && (
        <div className="input-icon" style={{ maxWidth: 420 }}>
          <Search size={18} aria-hidden="true" />
          <input className="input" type="search" placeholder="Buscar por município, entidade ou CNPJ" value={query} onChange={(event) => setQuery(event.target.value)} aria-label="Buscar na carteira" />
        </div>
      )}

      {cities.length === 0 ? (
        <Card>
          <Empty title="Sua carteira ainda está vazia" action={<Button variant="primary" icon={Plus} onClick={() => setAdding(true)}>Adicionar a primeira prefeitura</Button>}>
            {director
              ? "Os clientes da empresa você já acompanha pelo painel. Adicione aqui outras prefeituras e entidades que quer monitorar."
              : "Adicione as prefeituras e entidades públicas que você atende para acompanhar licitações, prazos e anotações de cada uma."}
          </Empty>
        </Card>
      ) : visible.length === 0 ? (
        <Card><Empty title="Nenhum cliente encontrado">Revise o termo buscado.</Empty></Card>
      ) : (
        <div className="grid grid-auto enter">
          {visible.map((city) => (
            <article key={city.code} className="card interactive client-card">
              <header>
                <span className="client-seal" aria-hidden="true"><Landmark size={22} /></span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <h3><Link to={clientPath(city.code)} className="client-link">{city.name}</Link></h3>
                  <div className="row" style={{ gap: 8, marginTop: 6 }}>
                    <span className="subtle mono">IBGE {city.code}</span>
                    <Badge tone={city.municipal_scope ? "success" : "info"}>{city.municipal_scope ? "Município inteiro" : "Entidades específicas"}</Badge>
                    {city.municipal_scope && muted(city.code) && <Badge tone="neutral"><BellOff size={12} aria-hidden="true" /> Alertas desligados</Badge>}
                  </div>
                </div>
                {city.municipal_scope && <IconButton label={`Remover ${city.name} da carteira`} icon={Trash2} onClick={() => setRemoving({ ibge: city.code, name: city.name })} />}
              </header>
              {city.entities.length > 0 ? (
                <ul className="entity-list">
                  {city.entities.map((entity) => (
                    <li key={entity.cnpj}>
                      <Building2 size={18} aria-hidden="true" className="subtle" />
                      <div>
                        <strong><Link to={clientPath(city.code, entity.cnpj)} className="client-link">{entity.name}</Link></strong>
                        <span className="subtle mono">{formatCnpj(entity.cnpj)}</span>
                      </div>
                      {entity.monitoring_enabled && <Badge tone="success" plain>Monitorado</Badge>}
                      {!city.municipal_scope && muted(city.code, entity.cnpj) && <BellOff size={16} className="subtle" aria-label="Alertas desligados" />}
                      {!city.municipal_scope && (
                        <>
                          <IconButton label={`Anotações de ${entity.name}`} icon={NotebookPen} onClick={() => setNote({ ibge: city.code, cnpj: entity.cnpj, name: entity.name })} />
                          <IconButton label={`Remover ${entity.name}`} icon={Trash2} onClick={() => setRemoving({ ibge: city.code, cnpj: entity.cnpj, name: entity.name })} />
                        </>
                      )}
                    </li>
                  ))}
                </ul>
              ) : <p className="subtle" style={{ fontSize: 14 }}>Nenhuma entidade cadastrada neste município ainda.</p>}
              <div className="row" style={{ marginTop: "auto" }}>
                {city.municipal_scope && <Button size="sm" variant="secondary" icon={NotebookPen} onClick={() => setNote({ ibge: city.code, name: city.name })}>Anotações</Button>}
                <Link className="btn primary sm" to={clientPath(city.code)}><Landmark size={16} aria-hidden="true" /> Painel do cliente <ChevronRight size={16} aria-hidden="true" /></Link>
              </div>
            </article>
          ))}
        </div>
      )}

      {kept.length > 0 && (
        <Card>
          <div className="row" style={{ gap: 10, marginBottom: 8 }}>
            <Archive size={18} aria-hidden="true" className="subtle" />
            <h2 style={{ fontSize: 16, margin: 0 }}>Anotações de clientes que saíram da sua carteira</h2>
          </div>
          <p className="subtle" style={{ fontSize: 14, marginBottom: 12 }}>Continuam suas e só você as vê. Ficam disponíveis para consulta.</p>
          <ul className="entity-list">
            {kept.map((item) => (
              <li key={`${item.ibge}-${item.cnpj ?? ""}`}>
                <NotebookPen size={18} aria-hidden="true" className="subtle" />
                <div>
                  <strong>{item.name}</strong>
                  <span className="subtle">{item.cnpj ? `${item.city} · ${formatCnpj(item.cnpj)}` : `IBGE ${item.ibge}`}</span>
                </div>
                <Button size="sm" variant="secondary" onClick={() => setNote({ ibge: item.ibge, cnpj: item.cnpj, name: item.name })}>Ler</Button>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {adding && <AddClient director={director} onClose={() => { setAdding(false); history.replaceState(null, "", "/carteira"); }} onDone={async () => { setAdding(false); history.replaceState(null, "", "/carteira"); await profile.reload(); }} />}
      {note && <NoteDrawer target={note} onClose={() => setNote(null)} />}
      {removing && (
        <Dialog
          title="Remover da carteira?"
          onClose={() => setRemoving(null)}
          footer={<><Button onClick={() => setRemoving(null)}>Cancelar</Button><Button variant="danger" icon={Trash2} onClick={release}>Remover</Button></>}
        >
          <p><strong>{removing.name}</strong> deixa de aparecer na sua carteira. {director ? "Se for cliente de algum grupo, continua no seu painel como cliente da empresa." : "O cadastro continua no grupo e a administração pode atribuí-lo de novo."}</p>
        </Dialog>
      )}
    </div>
  );
}
