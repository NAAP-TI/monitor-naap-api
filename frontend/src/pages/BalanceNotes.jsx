// Notas explicativas da Análise de balanços: modelos do setor público, campos vinculados aos valores, prévia,
// histórico de versões, exercício anterior e exportação (Word e impressão/PDF). Funciona sem IA.
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown, ArrowUp, Braces, CalendarClock, Copy, Eye, FileDown, History, LayoutTemplate, PenLine, Plus, Printer,
  Save, Search, Table2, Trash2, Undo2,
} from "lucide-react";
import { api, download } from "../api.js";
import { Badge, Button, Callout, Card, Dialog, Empty, Field, IconButton, LoadingCard, formatDateTime, useToast } from "../components/ui.jsx";

export const BASE = "/api/balancos";
export const decimal = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const PENDING = /(\[COMPLETAR[^\]]*\])/;

// Aceita "1.234.567,89", "1234567.89" e "-R$ 10,00". Vazio vira null.
export function parseAmount(text) {
  const clean = String(text ?? "").replace(/R\$|\s/g, "");
  if (!clean) return null;
  const normalized = clean.includes(",") ? clean.replace(/\./g, "").replace(",", ".") : clean;
  const value = Number(normalized.replace(/^\((.*)\)$/, "-$1"));
  return Number.isFinite(value) ? value : NaN;
}

// Modelos, campos vinculados, quadros e a análise do exercício anterior. Recarrega quando a análise muda.
export function useSupport(id, stamp, enabled = true) {
  const [support, setSupport] = useState(null);
  useEffect(() => {
    if (!enabled) return undefined;
    let active = true;
    api(`${BASE}/${id}/notas/apoio`).then((data) => active && setSupport(data), () => active && setSupport(null));
    return () => { active = false; };
  }, [id, stamp, enabled]);
  return support;
}

// ---------- Início sem IA ----------

export function RulesStart({ item, support, onDone }) {
  const toast = useToast();
  const [choosing, setChoosing] = useState(false);
  const [busy, setBusy] = useState(false);
  const previous = support?.previous_analysis;

  const carry = async () => {
    setBusy(true);
    try {
      onDone(await api(`${BASE}/${item.id}/notas/anterior`, { method: "POST", body: { revision: item.notes_revision ?? 0 } }));
      toast(`Notas de ${previous.year} trazidas. Os campos vinculados já mostram os valores de ${item.year}.`);
    } catch (failure) {
      toast(failure.message, "error");
      setBusy(false);
    }
  };

  return (
    <Card title="Montar as notas sem IA" description="Escolha os modelos do setor público e digite os valores dos demonstrativos. As notas se preenchem sozinhas com os campos vinculados.">
      <div className="stack">
        <ul className="balance-pending">
          <li>Modelos alinhados às NBC TSP, ao MCASP, à Lei 4.320/64 e ao CTSP 02, sugeridos conforme os valores informados.</li>
          <li>Campos e quadros comparativos com o exercício anterior, atualizados a cada correção de valor.</li>
          <li>O que só você sabe fica marcado com [COMPLETAR] para não passar despercebido.</li>
        </ul>
        <div className="row">
          <Button variant="primary" icon={LayoutTemplate} disabled={!support} onClick={() => setChoosing(true)}>Escolher modelos</Button>
          {previous?.notes > 0 && <Button icon={CalendarClock} loading={busy} onClick={carry}>Partir das notas de {previous.year}</Button>}
        </div>
      </div>
      {choosing && support && <ModelsDialog item={item} support={support} fixedMode="substituir" onClose={() => setChoosing(false)} onDone={onDone} />}
    </Card>
  );
}

// ---------- Modelos ----------

function ModelsDialog({ item, support, fixedMode, onClose, onDone }) {
  const toast = useToast();
  const [selected, setSelected] = useState(() => new Set(support.models.filter((model) => model.suggested).map((model) => model.key)));
  const [mode, setMode] = useState(fixedMode ?? "acrescentar");
  const [busy, setBusy] = useState(false);
  const groups = useMemo(() => support.models.reduce((all, model) => {
    (all[model.group] ??= []).push(model);
    return all;
  }, {}), [support.models]);
  const toggle = (key) => setSelected((current) => {
    const next = new Set(current);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });

  const apply = async () => {
    setBusy(true);
    try {
      const models = support.models.map((model) => model.key).filter((key) => selected.has(key));
      onDone(await api(`${BASE}/${item.id}/notas/modelos`, { method: "POST", body: { models, mode, revision: item.notes_revision ?? 0 } }));
      toast(`${models.length} ${models.length === 1 ? "nota incluída" : "notas incluídas"} a partir dos modelos.`);
      onClose();
    } catch (failure) {
      toast(failure.message, "error");
      setBusy(false);
    }
  };

  return (
    <Dialog title="Modelos de notas explicativas" wide onClose={onClose}
      footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" icon={LayoutTemplate} loading={busy} disabled={!selected.size} onClick={apply}>Usar {selected.size} {selected.size === 1 ? "modelo" : "modelos"}</Button></>}>
      <div className="stack">
        <p className="subtle">Os marcados são sugeridos pelos valores desta análise. A ordem segue o CTSP 02: contexto e base de preparação primeiro, depois os itens patrimoniais com a política contábil junto, orçamento, fluxos e demais divulgações.</p>
        {!fixedMode && item.notes?.length > 0 && (
          <div className="segmented" role="group" aria-label="Como incluir">
            <button type="button" aria-pressed={mode === "acrescentar"} onClick={() => setMode("acrescentar")}>Acrescentar ao fim</button>
            <button type="button" aria-pressed={mode === "substituir"} onClick={() => setMode("substituir")}>Substituir as notas atuais</button>
          </div>
        )}
        {mode === "substituir" && item.notes?.length > 0 && <Callout tone="warning">As notas atuais vão para o histórico de versões e podem ser recuperadas.</Callout>}
        {Object.entries(groups).map(([group, models]) => (
          <fieldset key={group} className="balance-models">
            <legend>{group}</legend>
            {models.map((model) => (
              <label key={model.key} className="balance-model">
                <input type="checkbox" checked={selected.has(model.key)} onChange={() => toggle(model.key)} />
                <span><strong>{model.title}</strong><span className="subtle">{model.hint}</span></span>
              </label>
            ))}
          </fieldset>
        ))}
      </div>
    </Dialog>
  );
}

// ---------- Campos vinculados ----------

function FieldPicker({ support, onPick, onClose }) {
  const [kind, setKind] = useState("campos");
  const [query, setQuery] = useState("");
  const [onlyFilled, setOnlyFilled] = useState(true);
  const normalize = (text) => text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const fields = useMemo(() => {
    const term = normalize(query.trim());
    return support.fields.filter((field) => (!onlyFilled || field.text !== null)
      && (!term || normalize(`${field.label} ${field.key} ${field.group}`).includes(term)));
  }, [support.fields, query, onlyFilled]);
  const groups = fields.reduce((all, field) => {
    (all[field.group] ??= []).push(field);
    return all;
  }, {});

  return (
    <Dialog title="Inserir na nota" wide onClose={onClose} footer={<Button onClick={onClose}>Fechar</Button>}>
      <div className="stack">
        <div className="segmented" role="group" aria-label="Tipo">
          <button type="button" aria-pressed={kind === "campos"} onClick={() => setKind("campos")}><Braces size={14} aria-hidden="true" /> Campo vinculado</button>
          <button type="button" aria-pressed={kind === "quadros"} onClick={() => setKind("quadros")}><Table2 size={14} aria-hidden="true" /> Quadro comparativo</button>
        </div>
        {kind === "campos" ? (
          <>
            <p className="subtle">O campo mostra sempre o valor atual da análise: corrigiu um valor, todas as notas mudam juntas. Sem valor, ele aparece como [COMPLETAR].</p>
            <div className="row">
              <label className="input-icon grow">
                <Search size={16} aria-hidden="true" />
                <input className="input" placeholder="Buscar campo (ex.: caixa, receita, liquidez)" value={query} onChange={(event) => setQuery(event.target.value)} autoFocus />
              </label>
              <label className="row subtle" style={{ gap: 6 }}><input type="checkbox" checked={onlyFilled} onChange={(event) => setOnlyFilled(event.target.checked)} /> Só com valor</label>
            </div>
            {fields.length === 0 ? <Empty title="Nenhum campo encontrado">Desmarque “Só com valor” ou digite os valores na aba Valores.</Empty> : (
              <div className="balance-fields">
                {Object.entries(groups).map(([group, items]) => (
                  <Fragment key={group}>
                    <h3>{group}</h3>
                    {items.map((field) => (
                      <button key={field.key} type="button" className="balance-field" onClick={() => onPick(`{{${field.key}}}`)}>
                        <span>{field.label}</span>
                        <span className={field.text === null ? "subtle" : "balance-field-value"}>{field.text ?? "sem valor"}</span>
                      </button>
                    ))}
                  </Fragment>
                ))}
              </div>
            )}
          </>
        ) : (
          <>
            <p className="subtle">O quadro entra numa linha própria e mostra o exercício, o anterior e a variação. Linhas sem valor nos dois exercícios são omitidas.</p>
            <div className="balance-fields">
              {support.tables.map((table) => (
                <button key={table.key} type="button" className="balance-field" onClick={() => onPick(`\n[[tabela:${table.key}]]\n`)}>
                  <span>{table.title}</span>
                  <Table2 size={16} aria-hidden="true" />
                </button>
              ))}
            </div>
          </>
        )}
      </div>
    </Dialog>
  );
}

// ---------- Prévia ----------

function Marked({ text }) {
  return text.split(PENDING).map((part, index) => (PENDING.test(part) ? <mark key={index}>{part}</mark> : <Fragment key={index}>{part}</Fragment>));
}

function NoteBody({ note }) {
  return note.blocks.map((block, index) => (block.type === "p" ? (
    <p key={index} className="balance-preview-text"><Marked text={block.text} /></p>
  ) : (
    <figure key={index} className="balance-preview-table">
      <figcaption>{block.title}</figcaption>
      <div className="table-wrap">
        <table className="table">
          <thead><tr>{block.columns.map((column, position) => <th key={position} className={block.numeric.includes(position) ? "r" : undefined}>{column}</th>)}</tr></thead>
          <tbody>{block.rows.map((row, line) => <tr key={line}>{row.map((cell, position) => <td key={position} className={block.numeric.includes(position) ? "r num" : undefined}>{cell}</td>)}</tr>)}</tbody>
        </table>
      </div>
    </figure>
  )));
}

function PrintView({ item, preview }) {
  if (!preview) return null;
  return (
    <div className="balance-print" aria-hidden="true">
      <h1>Notas explicativas às demonstrações contábeis</h1>
      <p className="balance-print-sub">{item.client} · Exercício encerrado em 31 de dezembro de {item.year}</p>
      {preview.notes.map((note, index) => (
        <section key={index}>
          <h2>Nota {index + 1} – {note.title}</h2>
          <NoteBody note={note} />
        </section>
      ))}
    </div>
  );
}

// ---------- Histórico ----------

function HistoryDialog({ item, onRestore, onClose }) {
  const toast = useToast();
  const [list, setList] = useState(null);
  const [busy, setBusy] = useState(null);
  useEffect(() => {
    api(`${BASE}/${item.id}/notas/versoes`).then(setList, (failure) => { toast(failure.message, "error"); onClose(); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item.id]);

  const restore = async (version) => {
    setBusy(version.id);
    try {
      const { notes } = await api(`${BASE}/${item.id}/notas/versoes/${version.id}`);
      onRestore(notes);
      onClose();
    } catch (failure) {
      toast(failure.message, "error");
      setBusy(null);
    }
  };

  return (
    <Dialog title="Histórico das notas" onClose={onClose} footer={<Button onClick={onClose}>Fechar</Button>}>
      {!list ? <LoadingCard lines={3} /> : list.length === 0 ? (
        <Empty title="Nenhuma versão anterior">Cada vez que as notas são salvas, trocadas por modelos ou refeitas pela IA, a versão anterior fica aqui (até 30).</Empty>
      ) : (
        <div className="stack">
          <p className="subtle">Recuperar carrega a versão no editor. Ela só substitui as notas atuais quando você salvar.</p>
          <ul className="plain-list">
            {list.map((version) => (
              <li key={version.id} className="list-item">
                <div className="grow">
                  <strong>{formatDateTime(version.saved_at)}</strong>
                  <span className="meta">{version.count} {version.count === 1 ? "nota" : "notas"}: {version.titles.slice(0, 4).join(", ")}{version.titles.length > 4 ? "…" : ""}</span>
                </div>
                <Button size="sm" icon={Undo2} loading={busy === version.id} onClick={() => restore(version)}>Recuperar</Button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Dialog>
  );
}

// ---------- Editor ----------

export function NotesEditor({ item, support, onSaved, onReplaced }) {
  const toast = useToast();
  const [notes, setNotes] = useState(item.notes);
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState("editar");
  const [preview, setPreview] = useState(null);
  const [dialog, setDialog] = useState(null);
  const [carrying, setCarrying] = useState(false);
  const areas = useRef([]);
  const dirty = JSON.stringify(notes) !== JSON.stringify(item.notes);
  const previous = support?.previous_analysis;

  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (event) => { event.preventDefault(); event.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  // Prévia renderizada no servidor (mesma regra da exportação), com pausa curta durante a digitação.
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => {
      api(`${BASE}/${item.id}/notas/previa`, { method: "POST", body: { notes }, signal: controller.signal })
        .then(setPreview, (failure) => failure.name !== "AbortError" && setPreview(null));
    }, 350);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [notes, item.id, item.updated_at]);

  const update = (index, change) => setNotes((current) => current.map((note, position) => (position === index ? { ...note, ...change } : note)));
  const move = (index, step) => setNotes((current) => {
    const next = [...current];
    [next[index], next[index + step]] = [next[index + step], next[index]];
    return next;
  });

  const insert = (token) => {
    const index = dialog.index;
    const area = areas.current[index];
    const text = notes[index].text;
    const start = area?.selectionStart ?? text.length;
    const end = area?.selectionEnd ?? text.length;
    update(index, { text: text.slice(0, start) + token + text.slice(end) });
    setDialog(null);
    requestAnimationFrame(() => {
      area?.focus();
      area?.setSelectionRange(start + token.length, start + token.length);
    });
  };

  const save = async () => {
    setBusy(true);
    try {
      const { revision } = await api(`${BASE}/${item.id}/notas`, { method: "PUT", body: { notes, revision: item.notes_revision } });
      onSaved(revision, notes);
      toast("Notas salvas.");
    } catch (failure) {
      toast(failure.message, "error");
    } finally {
      setBusy(false);
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(preview.text);
      toast("Notas copiadas com os valores. Cole no Word ou no sistema contábil.");
    } catch {
      toast("O navegador não deixou copiar. Use Exportar para Word.", "error");
    }
  };

  const exportWord = async () => {
    try {
      await download(`${BASE}/${item.id}/notas.docx`);
    } catch (failure) {
      toast(failure.message, "error");
    }
  };

  const carry = async () => {
    setCarrying(true);
    try {
      onReplaced(await api(`${BASE}/${item.id}/notas/anterior`, { method: "POST", body: { revision: item.notes_revision } }));
      toast(`Notas de ${previous.year} trazidas. As atuais ficaram no histórico.`);
      setDialog(null);
    } catch (failure) {
      toast(failure.message, "error");
    } finally {
      setCarrying(false);
    }
  };

  const missing = preview?.missing ?? 0;
  const locked = dirty ? "Salve ou descarte as alterações antes" : undefined;

  return (
    <>
      <div className="balance-toolbar">
        <div className="segmented" role="group" aria-label="Modo de exibição">
          <button type="button" aria-pressed={view === "editar"} onClick={() => setView("editar")}><PenLine size={14} aria-hidden="true" /> Editar</button>
          <button type="button" aria-pressed={view === "previa"} onClick={() => setView("previa")}><Eye size={14} aria-hidden="true" /> Prévia</button>
        </div>
        <div className="row">
          <Button icon={LayoutTemplate} disabled={!support || !!locked} title={locked} onClick={() => setDialog({ type: "modelos" })}>Modelos</Button>
          {previous?.notes > 0 && <Button icon={CalendarClock} disabled={!!locked} title={locked} onClick={() => setDialog({ type: "anterior" })}>Notas de {previous.year}</Button>}
          <Button icon={History} onClick={() => setDialog({ type: "historico" })}>Histórico</Button>
          <Button variant="primary" icon={Save} loading={busy} disabled={!dirty} onClick={save}>Salvar notas</Button>
        </div>
      </div>
      <div className="balance-toolbar">
        <p className="subtle">
          {missing ? <><Badge tone="warning">{missing} {missing === 1 ? "pendência" : "pendências"}</Badge> trechos [COMPLETAR] e campos sem valor. </> : preview ? "Nenhuma pendência. " : ""}
          Campos entre chaves, como {"{{bp.caixa_equivalentes}}"}, mostram o valor atual da análise.
        </p>
        <div className="row">
          <Button size="sm" icon={Copy} disabled={!preview} onClick={copy}>Copiar</Button>
          <Button size="sm" icon={Printer} disabled={!preview} onClick={() => window.print()}>Imprimir ou PDF</Button>
          <Button size="sm" icon={FileDown} disabled={!!locked || !item.notes.length} title={locked} onClick={exportWord}>Word</Button>
        </div>
      </div>

      {notes.length === 0 && <Card><Empty title="Nenhuma nota ainda" action={<Button variant="primary" icon={LayoutTemplate} disabled={!support} onClick={() => setDialog({ type: "modelos" })}>Escolher modelos</Button>}>Comece pelos modelos do setor público ou adicione uma nota em branco.</Empty></Card>}

      {notes.map((note, index) => {
        const rendered = preview?.notes[index];
        return (
          <Card key={index} className="balance-note">
            <div className="balance-note-head">
              <span className="balance-note-number">Nota {index + 1}</span>
              {view === "editar" ? (
                <input className="input" value={note.title} maxLength={200} aria-label={`Título da nota ${index + 1}`} onChange={(event) => update(index, { title: event.target.value })} />
              ) : <strong className="grow">{rendered?.title ?? note.title}</strong>}
              {rendered?.missing.length > 0 && <Badge tone="warning">{rendered.missing.length} a completar</Badge>}
              {view === "editar" && (
                <>
                  <IconButton label="Inserir campo ou quadro" icon={Braces} disabled={!support} onClick={() => setDialog({ type: "campo", index })} />
                  <IconButton label="Subir nota" icon={ArrowUp} disabled={index === 0} onClick={() => move(index, -1)} />
                  <IconButton label="Descer nota" icon={ArrowDown} disabled={index === notes.length - 1} onClick={() => move(index, 1)} />
                  <IconButton label="Remover nota" icon={Trash2} onClick={() => setNotes((current) => current.filter((_, position) => position !== index))} />
                </>
              )}
            </div>
            {view === "editar" ? (
              <textarea ref={(element) => { areas.current[index] = element; }} className="textarea balance-note-text" value={note.text} maxLength={30000} aria-label={`Texto da nota ${index + 1}`}
                rows={Math.min(24, Math.max(6, Math.ceil(note.text.length / 90) + note.text.split("\n").length))}
                onChange={(event) => update(index, { text: event.target.value })} />
            ) : rendered ? <div className="balance-preview"><NoteBody note={rendered} /></div> : <LoadingCard lines={3} />}
          </Card>
        );
      })}
      <Button icon={Plus} onClick={() => setNotes((current) => [...current, { title: "Nova nota", text: "" }])} disabled={notes.length >= 60}>Adicionar nota em branco</Button>

      <PrintView item={item} preview={preview} />
      {dialog?.type === "modelos" && <ModelsDialog item={item} support={support} onClose={() => setDialog(null)} onDone={onReplaced} />}
      {dialog?.type === "campo" && <FieldPicker support={support} onPick={insert} onClose={() => setDialog(null)} />}
      {dialog?.type === "historico" && <HistoryDialog item={item} onRestore={(restored) => { setNotes(restored); setView("editar"); toast("Versão carregada no editor. Salve para manter."); }} onClose={() => setDialog(null)} />}
      {dialog?.type === "anterior" && (
        <Dialog title={`Partir das notas de ${previous.year}`} onClose={() => setDialog(null)}
          footer={<><Button onClick={() => setDialog(null)}>Cancelar</Button><Button variant="primary" icon={CalendarClock} loading={carrying} onClick={carry}>Trazer notas</Button></>}>
          <p>As {previous.notes} notas da análise de {previous.year} substituem as atuais, que ficam no histórico. Campos vinculados passam a mostrar os valores de {item.year}; números digitados à mão no texto continuam como estavam, então revise cada nota.</p>
        </Dialog>
      )}
    </>
  );
}

// ---------- Valores ----------

export function Values({ item, catalog, support, onSaved }) {
  const toast = useToast();
  const sections = Object.entries(catalog).filter(([section]) => section !== "anterior");
  const toText = (value) => (value === null || value === undefined ? "" : decimal.format(value));
  const initial = useMemo(() => ({
    atual: Object.fromEntries(sections.map(([section, { fields }]) => [section,
      Object.fromEntries(fields.map(({ key }) => [key, toText(item.extraction?.valores?.[section]?.[key])]))])),
    anterior: Object.fromEntries(sections.map(([section, { fields }]) => [section,
      Object.fromEntries(fields.map(({ key }) => [key, toText(support?.previous?.[section]?.[key])]))])),
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [catalog, item.extraction, support?.previous]);
  const [form, setForm] = useState(initial);
  const [busy, setBusy] = useState(false);
  useEffect(() => setForm(initial), [initial]);
  const sources = item.extraction?.fontes ?? {};
  const all = Object.values(form).flatMap((group) => Object.values(group).flatMap((fields) => Object.values(fields)));
  const invalid = all.some((text) => Number.isNaN(parseAmount(text)));
  const dirty = JSON.stringify(form) !== JSON.stringify(initial);
  const prior = support?.previous_analysis;

  const set = (column, section, key, text) => setForm((current) => ({ ...current, [column]: { ...current[column], [section]: { ...current[column][section], [key]: text } } }));
  const parsed = (column) => Object.fromEntries(Object.entries(form[column]).map(([section, fields]) => [section,
    Object.fromEntries(Object.entries(fields).map(([key, text]) => [key, parseAmount(text)]))]));

  const bring = () => {
    setForm((current) => ({ ...current, anterior: Object.fromEntries(Object.entries(current.anterior).map(([section, fields]) => [section,
      Object.fromEntries(Object.entries(fields).map(([key, text]) => {
        const value = prior.values?.[section]?.[key];
        return [key, value === null || value === undefined ? text : decimal.format(value)];
      }))])) }));
    toast(`Valores de ${prior.year} copiados para a coluna ${item.year - 1}. Confira e salve.`);
  };

  const save = async () => {
    setBusy(true);
    try {
      onSaved(await api(`${BASE}/${item.id}/valores`, { method: "PUT", body: { values: parsed("atual"), previous: parsed("anterior") } }));
    } catch (failure) {
      toast(failure.message, "error");
    } finally {
      setBusy(false);
    }
  };

  if (!support) return <LoadingCard lines={6} />;
  return (
    <>
      <div className="balance-toolbar">
        <p className="subtle">
          {item.model === "regras" ? "Digite os valores dos demonstrativos" : "Valores lidos pela IA"}, em reais, do exercício e do anterior.
          Ao salvar, indicadores, conferências, campos vinculados e quadros das notas são recalculados. Campo vazio = não informado.
        </p>
        <div className="row">
          {prior && <Button icon={CalendarClock} onClick={bring}>Trazer {prior.year} da análise anterior</Button>}
          <Button variant="primary" icon={Save} loading={busy} disabled={!dirty || invalid} onClick={save}>Salvar e recalcular</Button>
        </div>
      </div>
      <div className="balance-values-grid">
        {sections.map(([section, { title, fields }]) => (
          <Card key={section} title={title}>
            <div className="balance-values">
              <div className="balance-value balance-value-head" aria-hidden="true"><span /><span>{item.year}</span><span>{item.year - 1}</span></div>
              {fields.map(({ key, label }) => {
                const now = form.atual[section][key];
                const before = form.anterior[section][key];
                const wrong = Number.isNaN(parseAmount(now)) || Number.isNaN(parseAmount(before));
                return (
                  <div key={key} className="balance-value">
                    <span>{label}{sources[`${section}.${key}`] && <small className="subtle"> · {sources[`${section}.${key}`]}</small>}</span>
                    <input className="input num" inputMode="decimal" value={now} aria-label={`${label} em ${item.year}`} aria-invalid={Number.isNaN(parseAmount(now)) || undefined}
                      onChange={(event) => set("atual", section, key, event.target.value)} />
                    <input className="input num" inputMode="decimal" value={before} aria-label={`${label} em ${item.year - 1}`} aria-invalid={Number.isNaN(parseAmount(before)) || undefined}
                      onChange={(event) => set("anterior", section, key, event.target.value)} />
                    {wrong && <small className="error">Use o formato 1.234.567,89</small>}
                  </div>
                );
              })}
            </div>
          </Card>
        ))}
      </div>
    </>
  );
}
