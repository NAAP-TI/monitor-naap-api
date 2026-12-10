import { Download, Printer } from "lucide-react";
import { api } from "../api.js";
import { useProfile } from "../App.jsx";
import { Badge, Bars, Button, Card, Empty, LoadingCard, displayName, formatDateTime, number, useLoad } from "../components/ui.jsx";

const COLUMNS = [
  ["municipalities", "Municípios"], ["entities", "Entidades"], ["notes", "Anotações"],
  ["notices_30d", "Avisos (30 dias)"], ["requests_answered_30d", "Respostas (30 dias)"], ["requests_pending", "Pendentes"],
];

function exportCsv(report) {
  const escape = (value) => `"${String(value).replaceAll('"', '""')}"`;
  const lines = [["Pessoa", "Papel", ...COLUMNS.map(([, label]) => label)].map(escape).join(";")];
  for (const member of report.members) {
    lines.push([displayName(member.name), member.lead ? "Líder" : "Contador", ...COLUMNS.map(([key]) => member[key])].map(escape).join(";"));
  }
  const blob = new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = `relatorio-equipe-${new Date().toISOString().slice(0, 10)}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

export default function Reports() {
  const profile = useProfile();
  const report = useLoad(() => api("/api/perfil/equipe/relatorio"));
  const members = report.data?.members ?? [];
  const totals = Object.fromEntries(COLUMNS.map(([key]) => [key, members.reduce((sum, member) => sum + member[key], 0)]));

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <p className="overline">{profile.group}</p>
          <h1>Relatório da equipe</h1>
          <p>Distribuição das carteiras, uso do mural e tempo de resposta às solicitações. Exporte para planilha ou imprima para reuniões.</p>
        </div>
        <div className="row">
          <Button icon={Printer} onClick={() => print()} disabled={!report.data}>Imprimir</Button>
          <Button variant="primary" icon={Download} onClick={() => exportCsv(report.data)} disabled={!report.data}>Exportar CSV</Button>
        </div>
      </header>

      {report.loading ? <LoadingCard lines={8} /> : report.error ? <Card><Empty title="Não foi possível gerar o relatório">{report.error.message}</Empty></Card> : (
        <>
          <div className="grid grid-2 enter">
            <Card title="Municípios por pessoa" description="Carteiras ativas hoje.">
              <Bars label="Municípios por pessoa" items={members.map((member) => ({ label: displayName(member.name), value: member.municipalities }))} />
            </Card>
            <Card title="Respostas a solicitações" description="Solicitações respondidas ou recusadas nos últimos 30 dias.">
              <Bars label="Respostas por pessoa" items={members.map((member) => ({ label: displayName(member.name), value: member.requests_answered_30d }))} />
            </Card>
          </div>
          <Card title="Indicadores por pessoa" description={`Gerado em ${formatDateTime(report.data.generated_at)}`} flush>
            {members.length === 0 ? <Empty title="Sem pessoas ativas no grupo" /> : (
              <div className="table-wrap">
                <table className="table responsive">
                  <thead><tr><th>Pessoa</th>{COLUMNS.map(([key, label]) => <th key={key} className="r">{label}</th>)}</tr></thead>
                  <tbody>
                    {members.map((member) => (
                      <tr key={member.username}>
                        <td className="primary-cell"><strong>{displayName(member.name)}</strong><span>{member.lead ? "Líder" : "Contador"}</span></td>
                        {COLUMNS.map(([key, label]) => (
                          <td key={key} className="r" data-label={label}>
                            {key === "requests_pending" && member[key] > 0 ? <Badge tone="warning">{member[key]}</Badge> : number.format(member[key])}
                          </td>
                        ))}
                      </tr>
                    ))}
                    <tr style={{ background: "var(--sunken)", fontWeight: 800 }}>
                      <td className="primary-cell"><strong>Total do grupo</strong></td>
                      {COLUMNS.map(([key, label]) => <td key={key} className="r" data-label={label}>{number.format(totals[key])}</td>)}
                    </tr>
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
