// Ferramentas determinísticas da rotina de contabilidade pública. Todo cálculo roda no navegador.
import { useMemo, useState } from "react";
import { Badge, Callout, Field, formatCnpj, formatDate, money, number } from "../components/ui.jsx";

const percent = new Intl.NumberFormat("pt-BR", { style: "percent", minimumFractionDigits: 2, maximumFractionDigits: 2 });

function parseMoney(value) {
  if (typeof value === "number") return value;
  const clean = String(value ?? "").replace(/[^\d,.-]/g, "");
  const normalized = clean.includes(",") ? clean.replace(/\./g, "").replace(",", ".") : clean;
  const result = Number.parseFloat(normalized);
  return Number.isFinite(result) ? result : 0;
}

function MoneyInput({ label, value, onChange, hint }) {
  return (
    <Field label={label} hint={hint}>
      <input className="input num" inputMode="decimal" value={value} onChange={(event) => onChange(event.target.value)} placeholder="0,00" />
    </Field>
  );
}

function Result({ overline, value, children }) {
  return (
    <div className="result-panel" role="status" aria-live="polite">
      <p className="overline">{overline}</p>
      <p className="result-value">{value}</p>
      {children}
    </div>
  );
}

/* ---------- Prazos mínimos de propostas (Lei 14.133/2021, art. 55) ---------- */

const PRAZOS = [
  ["bens-preco", "Bens · menor preço ou maior desconto", 8, "art. 55, I, a"],
  ["bens-outros", "Bens · demais critérios", 15, "art. 55, I, b"],
  ["servicos-comuns", "Serviços comuns e obras/serviços comuns de engenharia · menor preço ou maior desconto", 10, "art. 55, II, a"],
  ["servicos-especiais", "Serviços especiais e obras/serviços especiais de engenharia · menor preço ou maior desconto", 25, "art. 55, II, b"],
  ["integrada", "Contratação integrada", 60, "art. 55, II, c"],
  ["semi-integrada", "Contratação semi-integrada ou demais casos de serviços e obras", 35, "art. 55, II, d"],
  ["leilao", "Leilão", 15, "art. 55, III"],
  ["tecnica", "Técnica e preço, melhor técnica ou conteúdo artístico", 35, "art. 55, IV"],
];

function easter(year) {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(year, month - 1, day));
}

function nationalHolidays(year) {
  const iso = (date) => date.toISOString().slice(0, 10);
  const goodFriday = easter(year);
  goodFriday.setUTCDate(goodFriday.getUTCDate() - 2);
  return new Map([
    [`${year}-01-01`, "Confraternização Universal"], [iso(goodFriday), "Sexta-feira Santa"], [`${year}-04-21`, "Tiradentes"],
    [`${year}-05-01`, "Dia do Trabalho"], [`${year}-09-07`, "Independência"], [`${year}-10-12`, "Nossa Senhora Aparecida"],
    [`${year}-11-02`, "Finados"], [`${year}-11-15`, "Proclamação da República"], [`${year}-11-20`, "Consciência Negra"],
    [`${year}-12-25`, "Natal"],
  ]);
}

export function addBusinessDays(start, days, extra = new Set()) {
  const date = new Date(start + "T00:00:00Z");
  const skipped = [];
  let counted = 0;
  while (counted < days) {
    date.setUTCDate(date.getUTCDate() + 1);
    const iso = date.toISOString().slice(0, 10);
    const weekday = date.getUTCDay();
    const holiday = nationalHolidays(date.getUTCFullYear()).get(iso) ?? (extra.has(iso) ? "Feriado local" : null);
    if (weekday === 0 || weekday === 6) continue;
    if (holiday) { skipped.push([iso, holiday]); continue; }
    counted += 1;
  }
  return { date: date.toISOString().slice(0, 10), skipped };
}

export function PrazosLicitacao() {
  const [published, setPublished] = useState(() => new Date().toISOString().slice(0, 10));
  const [kind, setKind] = useState("bens-preco");
  const [local, setLocal] = useState("");
  const option = PRAZOS.find(([key]) => key === kind);
  const extras = useMemo(() => new Set(local.split(/[\s,;]+/).map((value) => value.trim()).filter((value) => /^\d{4}-\d{2}-\d{2}$/.test(value))), [local]);
  const result = published ? addBusinessDays(published, option[2], extras) : null;

  return (
    <div className="grid grid-main">
      <div className="card stack">
        <Field label="Data de divulgação do edital" hint="A contagem exclui o dia da divulgação e inclui o do vencimento (art. 183).">
          <input className="input" type="date" value={published} onChange={(event) => setPublished(event.target.value)} />
        </Field>
        <Field label="Objeto e critério de julgamento">
          <select className="select" value={kind} onChange={(event) => setKind(event.target.value)}>
            {PRAZOS.map(([key, label, days]) => <option key={key} value={key}>{label} ({days} dias úteis)</option>)}
          </select>
        </Field>
        <Field label="Feriados municipais ou estaduais" hint="Opcional. Datas no formato AAAA-MM-DD separadas por vírgula.">
          <input className="input" value={local} onChange={(event) => setLocal(event.target.value)} placeholder="2026-01-25, 2026-07-09" />
        </Field>
      </div>
      {result && (
        <Result overline={`${option[2]} dias úteis · ${option[3]}`} value={formatDate(result.date)}>
          <p>Primeiro dia possível para a abertura das propostas. Feriados nacionais já descontados.</p>
          {result.skipped.length > 0 && (
            <dl className="kv" style={{ marginTop: 16 }}>
              {result.skipped.map(([date, name]) => <Row key={date} label={formatDate(date)} value={name} />)}
            </dl>
          )}
        </Result>
      )}
    </div>
  );
}

function Row({ label, value }) {
  return <><dt>{label}</dt><dd>{value}</dd></>;
}

/* ---------- Limites de dispensa (art. 75, I e II) ---------- */

const LIMITES = {
  2026: { engenharia: 130984.20, demais: 65492.11, pequenas: 13098.41, norma: "Decreto nº 12.807/2025" },
  2025: { engenharia: 125451.15, demais: 62725.59, pequenas: 12545.11, norma: "Decreto nº 12.343/2024" },
};

export function LimitesDispensa() {
  const [year, setYear] = useState("2026");
  const [type, setType] = useState("demais");
  const [spent, setSpent] = useState("");
  const [planned, setPlanned] = useState("");
  const limits = LIMITES[year];
  const limit = limits[type];
  const total = parseMoney(spent) + parseMoney(planned);
  const ratio = total / limit;
  const status = ratio > 1 ? ["danger", "Ultrapassa o limite: exige licitação"] : ratio > 0.8 ? ["warning", "Próximo do limite"] : ["success", "Dentro do limite"];

  return (
    <div className="grid grid-main">
      <div className="card stack">
        <div className="form-grid">
          <Field label="Exercício">
            <select className="select" value={year} onChange={(event) => setYear(event.target.value)}>
              {Object.keys(LIMITES).sort().reverse().map((key) => <option key={key}>{key}</option>)}
            </select>
          </Field>
          <Field label="Natureza do objeto">
            <select className="select" value={type} onChange={(event) => setType(event.target.value)}>
              <option value="demais">Compras e demais serviços (inciso II)</option>
              <option value="engenharia">Obras, serviços de engenharia e manutenção de veículos (inciso I)</option>
            </select>
          </Field>
        </div>
        <MoneyInput label="Já contratado no exercício" hint="Mesmo objeto ou ramo de atividade, na mesma unidade gestora (art. 75, § 1º)." value={spent} onChange={setSpent} />
        <MoneyInput label="Nova contratação pretendida" value={planned} onChange={setPlanned} />
        <Callout tone="info">Pequenas compras de pronto pagamento (art. 95, § 2º): até <strong>{money.format(limits.pequenas)}</strong> em {year}.</Callout>
      </div>
      <Result overline={`Limite ${year} · ${limits.norma}`} value={money.format(limit)}>
        <dl className="kv" style={{ marginTop: 16 }}>
          <Row label="Somatório no exercício" value={<span className="num">{money.format(total)}</span>} />
          <Row label="Uso do limite" value={<span className="num">{percent.format(ratio || 0)}</span>} />
          <Row label="Saldo disponível" value={<span className="num">{money.format(Math.max(0, limit - total))}</span>} />
        </dl>
        <div style={{ marginTop: 16 }}><Badge tone={status[0]}>{status[1]}</Badge></div>
      </Result>
    </div>
  );
}

/* ---------- Índices constitucionais e LRF ---------- */

const INDICES = {
  educacao: { label: "Educação (MDE)", min: 0.25, base: "Receita de impostos e transferências", applied: "Aplicado em manutenção e desenvolvimento do ensino", rule: "CF, art. 212: mínimo de 25%." },
  saude: { label: "Saúde (ASPS)", min: 0.15, base: "Receita de impostos e transferências", applied: "Aplicado em ações e serviços públicos de saúde", rule: "LC 141/2012, art. 7º: mínimo de 15% para municípios." },
  fundeb: { label: "Fundeb 70%", min: 0.70, base: "Recursos anuais recebidos do Fundeb", applied: "Remuneração dos profissionais da educação básica", rule: "Lei 14.113/2020, art. 26: mínimo de 70%." },
  pessoal: { label: "Pessoal (LRF)", max: 0.54, base: "Receita corrente líquida (RCL)", applied: "Despesa total com pessoal do Executivo", rule: "LRF, art. 20, III, b: limite de 54%, prudencial de 51,3% e alerta de 48,6%." },
};

export function IndicesConstitucionais() {
  const [kind, setKind] = useState("educacao");
  const [base, setBase] = useState("");
  const [applied, setApplied] = useState("");
  const index = INDICES[kind];
  const ratio = parseMoney(base) ? parseMoney(applied) / parseMoney(base) : 0;
  let status;
  if (index.min) {
    status = ratio >= index.min ? ["success", "Mínimo cumprido"] : ["danger", `Faltam ${money.format((index.min - ratio) * parseMoney(base))} para o mínimo`];
  } else {
    status = ratio > index.max ? ["danger", "Acima do limite máximo"] : ratio > index.max * 0.95 ? ["danger", "Acima do limite prudencial"]
      : ratio > index.max * 0.9 ? ["warning", "Acima do limite de alerta"] : ["success", "Dentro dos limites"];
  }

  return (
    <div className="grid grid-main">
      <div className="card stack">
        <div className="segmented" role="group" aria-label="Índice">
          {Object.entries(INDICES).map(([key, item]) => <button key={key} type="button" aria-pressed={kind === key} onClick={() => setKind(key)}>{item.label}</button>)}
        </div>
        <MoneyInput label={index.base} value={base} onChange={setBase} />
        <MoneyInput label={index.applied} value={applied} onChange={setApplied} />
        <p className="subtle" style={{ fontSize: 13 }}>{index.rule}</p>
      </div>
      <Result overline={index.label} value={parseMoney(base) ? percent.format(ratio) : "—"}>
        <dl className="kv" style={{ marginTop: 16 }}>
          <Row label={index.min ? "Mínimo exigido" : "Limite máximo"} value={<span className="num">{money.format((index.min ?? index.max) * parseMoney(base))}</span>} />
          <Row label="Valor aplicado" value={<span className="num">{money.format(parseMoney(applied))}</span>} />
        </dl>
        {parseMoney(base) > 0 && <div style={{ marginTop: 16 }}><Badge tone={status[0]}>{status[1]}</Badge></div>}
      </Result>
    </div>
  );
}

/* ---------- Validador de CNPJ (numérico e alfanumérico) ---------- */

export function validCnpj(raw) {
  const value = raw.replace(/[.\/\s-]/g, "").toUpperCase();
  if (!/^[A-Z0-9]{12}[0-9]{2}$/.test(value) || /^(\d)\1{13}$/.test(value)) return { value, valid: false };
  const digit = (body) => {
    let weight = 2;
    let sum = 0;
    for (let index = body.length - 1; index >= 0; index -= 1) {
      sum += (body.charCodeAt(index) - 48) * weight;
      weight = weight === 9 ? 2 : weight + 1;
    }
    const rest = sum % 11;
    return rest < 2 ? 0 : 11 - rest;
  };
  const first = digit(value.slice(0, 12));
  const second = digit(value.slice(0, 12) + first);
  return { value, valid: value.endsWith(`${first}${second}`) };
}

export function ValidadorCnpj() {
  const [text, setText] = useState("");
  const rows = text.split(/[\n,;]+/).map((value) => value.trim()).filter(Boolean).slice(0, 500).map(validCnpj);
  const valid = rows.filter((row) => row.valid).length;
  return (
    <div className="grid grid-main">
      <div className="card stack">
        <Field label="CNPJs para conferir" hint="Um por linha. Aceita o formato alfanumérico que entra em vigor em julho de 2026.">
          <textarea className="textarea num" style={{ minHeight: 220 }} value={text} onChange={(event) => setText(event.target.value)} placeholder={"00.394.460/0058-87\n12ABC34501DE35"} />
        </Field>
      </div>
      <div className="card flush">
        <div className="card-head"><div><h2>Resultado</h2><p>{rows.length ? `${number.format(valid)} válidos de ${number.format(rows.length)}` : "Cole os CNPJs ao lado."}</p></div></div>
        <ul className="list">
          {rows.map((row, index) => (
            <li className="list-item" key={index}>
              <span className="grow mono">{formatCnpj(row.value) || row.value}</span>
              <Badge tone={row.valid ? "success" : "danger"}>{row.valid ? "Válido" : "Inválido"}</Badge>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/* ---------- Reajuste contratual por índice acumulado ---------- */

export function ReajusteContratual() {
  const [value, setValue] = useState("");
  const [base, setBase] = useState("");
  const [rates, setRates] = useState("");
  const list = rates.split(/[\s;]+/).map((item) => item.trim()).filter(Boolean).map((item) => parseMoney(item.replace("%", "")));
  const factor = list.reduce((acc, rate) => acc * (1 + rate / 100), 1);
  const updated = parseMoney(value) * factor;
  const anniversary = base ? new Date(new Date(base + "T12:00:00").setFullYear(new Date(base + "T12:00:00").getFullYear() + 1)).toISOString().slice(0, 10) : null;

  return (
    <div className="grid grid-main">
      <div className="card stack">
        <MoneyInput label="Valor atual do contrato" value={value} onChange={setValue} />
        <Field label="Data-base do orçamento estimado" hint="O reajuste é devido a cada 12 meses dessa data (Lei 14.133, art. 25, § 7º).">
          <input className="input" type="date" value={base} onChange={(event) => setBase(event.target.value)} />
        </Field>
        <Field label="Variações mensais do índice (%)" hint="Cole os 12 meses do índice previsto no contrato (IPCA, INCC…), separados por espaço ou ponto e vírgula.">
          <textarea className="textarea num" value={rates} onChange={(event) => setRates(event.target.value)} placeholder="0,16 0,42 0,56 0,43 0,26 0,24 0,26 -0,11 0,48 0,09 0,18 0,52" />
        </Field>
      </div>
      <Result overline={`Índice acumulado em ${list.length} ${list.length === 1 ? "mês" : "meses"}`} value={list.length ? percent.format(factor - 1) : "—"}>
        <dl className="kv" style={{ marginTop: 16 }}>
          <Row label="Novo valor" value={<span className="num">{money.format(updated)}</span>} />
          <Row label="Acréscimo" value={<span className="num">{money.format(updated - parseMoney(value))}</span>} />
          <Row label="Reajuste devido a partir de" value={anniversary ? formatDate(anniversary) : "Informe a data-base"} />
        </dl>
      </Result>
    </div>
  );
}
