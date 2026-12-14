import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Database, ExternalLink, FileText, Filter, Landmark, ListChecks, RefreshCw, Search, Wallet } from "lucide-react";
import { api } from "../api.js";
import { useRouter } from "../router.jsx";
import { reviewPath } from "./BidReview.jsx";
import { useProfile } from "../App.jsx";
import {
  Badge, Bars, Button, Callout, Card, Dialog, Empty, Field, Metric, formatCnpj, formatDateTime, money, number,
} from "../components/ui.jsx";

const STATES = "AC AL AP AM BA CE DF ES GO MA MT MS MG PA PB PR PE PI RJ RN RS RO RR SC SP SE TO".split(" ");
const MODALITIES = [[6, "Pregão eletrônico"], [7, "Pregão presencial"], [8, "Dispensa de licitação"], [9, "Inexigibilidade"]];

function localDay(offset = 0) {
  const date = new Date();
  date.setDate(date.getDate() + offset);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(date);
}

function documentControl(item) {
  const reference = /^([A-Z0-9]{12}[0-9]{2})-1-([0-9]{1,10})\/([0-9]{4})$/.exec(item.id ?? "");
  if (!reference || item.cnpj !== reference[1] || !URL.canParse(item.source_url)) return null;
  const path = new URL(item.source_url).pathname;
  return path.endsWith(`/orgaos/${reference[1]}/compras/${reference[3]}/${Number(reference[2])}`) ? item.id : null;
}

const estimated = (value) => (value === null || value === undefined || value === "" ? "Sigiloso ou não informado" : money.format(Number(value)));

function Detail({ item, onClose }) {
  const control = documentControl(item);
  const { navigate } = useRouter();
  const review = control && reviewPath(control);
  const [documents, setDocuments] = useState({ state: "idle", list: [], error: "" });
  const abort = useRef(null);
  useEffect(() => () => abort.current?.abort(), []);

  const load = async () => {
    abort.current = new AbortController();
    setDocuments({ state: "loading", list: [], error: "" });
    try {
      const data = await api(`/api/licitacoes/documentos?${new URLSearchParams({ control })}`, { signal: abort.current.signal });
      setDocuments({ state: "done", list: data.documents, error: "" });
    } catch (failure) {
      if (failure.name !== "AbortError") setDocuments({ state: "error", list: [], error: failure.message });
    }
  };

  return (
    <Dialog
      drawer
      title="Detalhes da contratação"
      onClose={onClose}
      footer={<>
        {review && <Button icon={ListChecks} onClick={() => navigate(review)}>Pontos de atenção</Button>}
        <a className="btn primary" href={item.source_url} target="_blank" rel="noopener noreferrer">Abrir no PNCP <ExternalLink size={16} aria-hidden="true" /></a>
      </>}
    >
      <div className="stack">
        <p style={{ fontSize: 16, fontWeight: 650, lineHeight: 1.5 }}>{item.title}</p>
        <div className="row"><Badge tone="info">{item.status ?? "Situação não informada"}</Badge><Badge tone="neutral" plain>{item.modality}</Badge></div>
        <dl className="kv">
          {[["Controle PNCP", <span className="mono">{item.id}</span>], ["Órgão", item.organization], ["CNPJ", <span className="mono">{formatCnpj(item.cnpj)}</span>],
            ["Unidade", item.unit], ["Município", [item.city, item.state].filter(Boolean).join(" / ")], ["Valor estimado", <span className="num">{estimated(item.value)}</span>],
            ["Publicação", formatDateTime(item.published)], ["Encerramento das propostas", formatDateTime(item.deadline)]].map(([label, value]) => (
            <FragmentRow key={label} label={label} value={value || "—"} />
          ))}
        </dl>
        <Card title="Documentos do edital" description="Lista oficial publicada no PNCP." flush>
          <div style={{ padding: "0 24px 20px" }}>
            {!control ? <p className="muted">Referência de documentos indisponível para esta contratação.</p> : documents.state === "idle" ? (
              <Button icon={FileText} onClick={load}>Consultar documentos</Button>
            ) : documents.state === "loading" ? (
              <p className="row muted"><span className="spinner" /> Consultando documentos no PNCP…</p>
            ) : documents.state === "error" ? (
              <div className="stack"><Callout tone="danger">{documents.error}</Callout><Button icon={RefreshCw} onClick={load}>Tentar novamente</Button></div>
            ) : documents.list.length === 0 ? <p className="muted">Nenhum documento publicado para esta contratação.</p> : (
              <ul className="entity-list">
                {documents.list.map((document) => (
                  <li key={document.number}>
                    <FileText size={18} aria-hidden="true" className="subtle" />
                    <div>
                      <a href={document.source_url} target="_blank" rel="noopener noreferrer"><strong>{document.title || `Documento ${document.number}`}</strong></a>
                      <span className="subtle">{[document.kind, document.published && formatDateTime(document.published)].filter(Boolean).join(" · ")}</span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Card>
      </div>
    </Dialog>
  );
}

function FragmentRow({ label, value }) {
  return <><dt>{label}</dt><dd>{value}</dd></>;
}

export default function Bids() {
  const profile = useProfile();
  const portfolioCnpjs = profile.municipalities.flatMap((city) => city.entities.map((entity) => ({ cnpj: entity.cnpj, name: entity.name })));
  const initialCnpj = new URLSearchParams(location.search).get("cnpj") ?? "";
  const [filters, setFilters] = useState({ start: localDay(-6), end: localDay(0), modality: 6, uf: "", cnpj: initialCnpj });
  const [applied, setApplied] = useState(null);
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState({ text: "", tone: "info" });
  const [quick, setQuick] = useState("");
  const [detail, setDetail] = useState(null);

  const query = (base, page = 1) => ({ ...base, cnpj: base.cnpj.replace(/[.\/\s-]/g, "").toUpperCase(), page });

  const cached = async (search) => (await api("/api/licitacoes?" + new URLSearchParams(search))).result;

  const run = useCallback(async (search, preferSaved = false) => {
    setBusy(true);
    setMessage({ text: "Consultando o PNCP. A resposta pode levar alguns segundos…", tone: "info" });
    try {
      if (preferSaved) {
        const saved = await cached(search);
        if (saved) {
          setResult(saved); setApplied(search); setQuick("");
          setMessage({ text: "Exibindo a página salva. Use Atualizar para buscar a versão mais recente.", tone: "info" });
          return;
        }
      }
      const data = await api("/api/licitacoes/atualizar", { method: "POST", body: search });
      setResult(data.result); setApplied(search); setQuick("");
      setMessage({ text: "", tone: "info" });
    } catch (failure) {
      let saved = null;
      try { saved = await cached(search); } catch { /* sem cópia salva */ }
      if (saved) { setResult(saved); setApplied(search); }
      setMessage({ text: failure.message + (saved ? " Mostrando a última consulta salva para estes filtros." : ""), tone: "danger" });
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    const search = query(filters);
    cached(search).then((saved) => {
      if (saved) { setResult(saved); setApplied(search); }
      else if (initialCnpj) run(search);
    }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const items = useMemo(() => {
    const term = quick.trim().toLowerCase();
    return (result?.items ?? []).filter((item) => !term || [item.title, item.organization, item.city, item.id].some((value) => value?.toLowerCase().includes(term)));
  }, [result, quick]);

  const pageValue = (result?.items ?? []).reduce((sum, item) => sum + (item.value ? Number(item.value) : 0), 0);
  const byCity = Object.entries((result?.items ?? []).reduce((acc, item) => {
    const key = item.city ? `${item.city}/${item.state}` : "Não informado";
    acc[key] = (acc[key] ?? 0) + 1;
    return acc;
  }, {})).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([label, value]) => ({ label, value }));

  const set = (key) => (event) => setFilters((current) => ({ ...current, [key]: key === "modality" ? Number(event.target.value) : event.target.value }));

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <p className="overline">Fonte oficial · PNCP</p>
          <h1>Licitações</h1>
          <p>Pesquise publicações do Portal Nacional de Contratações Públicas, inclusive de órgãos fora da sua carteira. Cada consulta fica salva para releitura.</p>
        </div>
      </header>

      <Card title="Filtros" description="Intervalo de até 31 dias." action={<Filter size={18} className="subtle" aria-hidden="true" />}>
        <form className="stack" onSubmit={(event) => { event.preventDefault(); run(query(filters)); }}>
          <div className="form-grid">
            <Field label="Data inicial"><input className="input" type="date" required value={filters.start} onChange={set("start")} /></Field>
            <Field label="Data final"><input className="input" type="date" required value={filters.end} onChange={set("end")} /></Field>
            <Field label="Modalidade">
              <select className="select" value={filters.modality} onChange={set("modality")}>
                {MODALITIES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </Field>
            <Field label="UF">
              <select className="select" value={filters.uf} onChange={set("uf")}>
                <option value="">Todas</option>
                {STATES.map((uf) => <option key={uf}>{uf}</option>)}
              </select>
            </Field>
            <Field label="CNPJ do órgão" hint={portfolioCnpjs.length ? "Sugestões da sua carteira" : "Opcional"}>
              <input className="input num" value={filters.cnpj} onChange={set("cnpj")} list="bid-cnpjs" maxLength={18} autoComplete="off" placeholder="Opcional" />
            </Field>
          </div>
          <datalist id="bid-cnpjs">{portfolioCnpjs.map((entity) => <option key={entity.cnpj} value={entity.cnpj}>{entity.name}</option>)}</datalist>
          <div className="spread">
            <span className="subtle" style={{ fontSize: 13 }}>
              {result ? <>Consulta de {formatDateTime(result.fetched_at)} · {result.cached ? <><Database size={13} aria-hidden="true" /> salva neste ambiente</> : "resposta direta do PNCP"}</> : "Nenhuma consulta feita ainda com estes filtros."}
            </span>
            <Button variant="primary" type="submit" loading={busy} icon={Search}>Consultar PNCP</Button>
          </div>
        </form>
      </Card>

      {message.text && <Callout tone={message.tone}>{message.text}</Callout>}

      {result && (
        <>
          <div className="grid grid-3 enter" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))" }}>
            <Metric icon={ListChecks} label="Publicações encontradas" value={result.total === null ? "—" : number.format(result.total)} hint={result.pages ? `${number.format(result.pages)} páginas` : undefined} />
            <Metric icon={Wallet} tone="gold" label="Valor estimado nesta página" value={pageValue ? money.format(pageValue).replace(/,\d{2}$/, "") : "—"} />
            <Metric icon={Landmark} tone="info" label="Municípios nesta página" value={number.format(byCity.length)} />
          </div>

          <div className="grid grid-main">
            <Card flush>
              <div className="card-head" style={{ alignItems: "center" }}>
                <div><h2>Resultados</h2><p>Página {number.format(result.page)}{result.pages ? ` de ${number.format(result.pages)}` : ""} · {number.format(items.length)} exibidas</p></div>
                <div className="input-icon" style={{ width: "min(280px, 100%)" }}>
                  <Search size={18} aria-hidden="true" />
                  <input className="input" type="search" placeholder="Filtrar nesta página" value={quick} onChange={(event) => setQuick(event.target.value)} aria-label="Filtrar resultados desta página" disabled={!result.items.length} />
                </div>
              </div>
              {items.length === 0 ? (
                <Empty title={result.items.length ? "Nada corresponde ao filtro" : "Nenhuma publicação no período"}>
                  {result.items.length ? "Limpe o filtro rápido para ver todos os resultados da página." : "Amplie o intervalo de datas, troque a modalidade ou remova a UF."}
                </Empty>
              ) : (
                <div className="table-wrap">
                  <table className="table responsive">
                    <thead><tr><th>Objeto</th><th>Município</th><th className="r">Valor estimado</th><th>Encerramento</th></tr></thead>
                    <tbody>
                      {items.map((item) => (
                        <tr key={item.id} className="clickable" tabIndex={0} onClick={() => setDetail(item)} onKeyDown={(event) => event.key === "Enter" && setDetail(item)}>
                          <td className="primary-cell" style={{ maxWidth: 420 }}><strong>{item.title}</strong><span>{item.organization}</span></td>
                          <td data-label="Município">{[item.city, item.state].filter(Boolean).join("/") || "—"}</td>
                          <td className="r" data-label="Valor estimado">{item.value ? money.format(Number(item.value)) : "—"}</td>
                          <td data-label="Encerramento" className="num">{formatDateTime(item.deadline)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <div className="pager">
                <Button size="sm" icon={ChevronLeft} disabled={busy || result.page <= 1} onClick={() => run({ ...applied, page: result.page - 1 }, true)}>Anterior</Button>
                <span className="subtle num" style={{ fontSize: 13 }}>Página {number.format(result.page)}</span>
                <Button size="sm" disabled={busy || !result.pages || result.page >= Math.min(result.pages, 5000)} onClick={() => run({ ...applied, page: result.page + 1 }, true)}>Próxima <ChevronRight size={16} aria-hidden="true" /></Button>
              </div>
            </Card>
            <Card title="Onde estão as publicações" description="Quantidade por município nesta página.">
              {byCity.length ? <Bars label="Publicações por município" items={byCity} /> : <p className="muted">Sem dados nesta página.</p>}
            </Card>
          </div>
        </>
      )}

      {!result && !busy && !message.text && (
        <Card><Empty title="Comece por uma consulta">Escolha o período e a modalidade. Para acompanhar um cliente específico, informe o CNPJ do órgão.</Empty></Card>
      )}

      {detail && <Detail item={detail} onClose={() => setDetail(null)} />}
    </div>
  );
}
