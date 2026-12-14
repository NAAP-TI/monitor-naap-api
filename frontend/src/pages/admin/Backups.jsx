// Backup e restauração: criar, agendar, baixar, enviar e restaurar (só administração geral).
import { useState } from "react";
import {
  ArchiveRestore, CalendarClock, DatabaseBackup, Download, HardDriveUpload, RotateCcw, ShieldAlert, Trash2,
} from "lucide-react";
import { api, download } from "../../api.js";
import { useProfile } from "../../App.jsx";
import {
  Badge, Button, Callout, Card, Dialog, Empty, Field, LoadingCard, formatDateTime, number, timeAgo, useLoad, useToast,
} from "../../components/ui.jsx";

const BASE = "/api/gestao/backups";
const KIND = {
  manual: ["Manual", "info"],
  scheduled: ["Automático", "neutral"],
  safety: ["Antes de restaurar", "warning"],
  uploaded: ["Arquivo enviado", "admin"],
};
const KEEP = [7, 14, 30, 60, 90];
const STALE_HOURS = 26;

function size(bytes) {
  if (bytes < 1024 * 1024) return `${number.format(Math.max(1, Math.round(bytes / 1024)))} KB`;
  return `${new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 }).format(bytes / 1024 / 1024)} MB`;
}

function contents(summary) {
  const parts = [
    [summary.people, "pessoa", "pessoas"],
    [summary.groups, "grupo", "grupos"],
    [summary.municipalities, "município", "municípios"],
    [summary.entities, "entidade", "entidades"],
  ];
  return parts.map(([value, one, many]) => `${number.format(value)} ${value === 1 ? one : many}`).join(" · ");
}

function when(backup) {
  // Arquivo enviado: o que importa é quando o backup original foi feito.
  return backup.kind === "uploaded" ? backup.source_created_at : backup.created_at;
}

export default function Backups() {
  const toast = useToast();
  const profile = useProfile();
  const list = useLoad(() => api(BASE));
  const [dialog, setDialog] = useState(null);
  const close = () => setDialog(null);

  if (list.loading && !list.data) return <div className="page"><LoadingCard lines={6} /></div>;
  if (list.error) {
    return <div className="page"><Card><Empty title="Não foi possível carregar os backups">{list.error.message}</Empty></Card></div>;
  }
  const { backups, settings, schema_version: version } = list.data;
  const latest = backups.find((item) => item.kind !== "uploaded");
  const stale = !latest || Date.now() - new Date(latest.created_at).getTime() > STALE_HOURS * 3600 * 1000;

  const fetchFile = async (backup) => {
    try {
      const name = await download(`${BASE}/${backup.id}/arquivo`);
      toast(`Arquivo ${name} baixado. Guarde fora do servidor.`);
    } catch (failure) {
      toast(failure.message, "error");
    }
  };

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <p className="overline">Administração</p>
          <h1>Backup e restauração</h1>
          <p>Retratos completos de pessoas, grupos, carteiras, clientes, anotações, avisos e histórico. Use para voltar atrás depois de um problema ou para levar os dados a outro servidor.</p>
        </div>
        <div className="row">
          <Button icon={HardDriveUpload} onClick={() => setDialog({ type: "upload" })}>Enviar arquivo</Button>
          <Button variant="primary" icon={DatabaseBackup} onClick={() => setDialog({ type: "create" })}>Fazer backup agora</Button>
        </div>
      </header>

      <div className="grid grid-main">
        <Card title="Situação" description={`Versão do banco: ${version}`}>
          {latest ? (
            <div className="backup-status">
              <Callout tone={stale ? "warning" : "success"}>
                Último backup {timeAgo(latest.created_at)} ({formatDateTime(latest.created_at)}).
                {stale && " Faça um backup agora ou confira se o backup automático está ligado."}
              </Callout>
              <p className="subtle">{contents(latest.summary)}</p>
            </div>
          ) : (
            <Callout tone="warning">Ainda não há nenhum backup. Faça o primeiro agora.</Callout>
          )}
          <Callout tone="info">
            Os backups ficam no mesmo banco do sistema. Para se proteger da perda do servidor, baixe um backup com frequência
            e guarde em outro lugar. O arquivo tem dados pessoais e as senhas em formato protegido (hash): trate como confidencial.
          </Callout>
        </Card>
        <ScheduleCard settings={settings} onSaved={list.reload} />
      </div>

      <Card flush title="Backups guardados" description="Automáticos e de segurança giram sozinhos. Manuais e arquivos enviados ficam até você excluir.">
        {backups.length === 0 ? <Empty title="Nenhum backup guardado">O primeiro backup automático sai no horário configurado.</Empty> : (
          <div className="table-wrap">
            <table className="table responsive">
              <thead>
                <tr><th>Backup</th><th>Tipo</th><th>Conteúdo</th><th className="r">Tamanho</th><th className="r">Ações</th></tr>
              </thead>
              <tbody>
                {backups.map((backup) => {
                  const [kind, tone] = KIND[backup.kind];
                  return (
                    <tr key={backup.id}>
                      <td className="primary-cell">
                        <strong>{formatDateTime(when(backup))}</strong>
                        <div className="meta subtle">
                          {backup.note || (backup.author ? `por ${backup.author}` : backup.created_by ? `por ${backup.created_by}` : "pelo sistema")}
                          {backup.kind === "uploaded" && ` · enviado ${timeAgo(backup.created_at)}`}
                        </div>
                        {backup.restored_at && <div className="meta subtle"><RotateCcw size={12} aria-hidden="true" /> Restaurado {formatDateTime(backup.restored_at)}</div>}
                      </td>
                      <td data-label="Tipo">
                        <Badge tone={tone}>{kind}</Badge>
                        {!backup.compatible && <> <Badge tone="danger">Versão {backup.schema_version}</Badge></>}
                      </td>
                      <td data-label="Conteúdo" className="subtle">{contents(backup.summary)}</td>
                      <td data-label="Tamanho" className="r">{size(backup.size_bytes)}</td>
                      <td data-label="Ações" className="r">
                        <div className="backup-actions">
                          <Button size="sm" variant="ghost" icon={Download} onClick={() => fetchFile(backup)}>Baixar</Button>
                          <Button size="sm" variant="ghost" icon={ArchiveRestore} disabled={!backup.compatible}
                            title={backup.compatible ? undefined : `Backup da versão ${backup.schema_version}; o sistema está na versão ${version}.`}
                            onClick={() => setDialog({ type: "restore", backup })}>Restaurar</Button>
                          <Button size="sm" variant="ghost" icon={Trash2} aria-label="Excluir backup" onClick={() => setDialog({ type: "delete", backup })} />
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {dialog?.type === "create" && <CreateDialog onClose={close} onDone={(item) => { close(); list.reload(); toast(`Backup feito: ${contents(item.summary)}.`); }} />}
      {dialog?.type === "upload" && (
        <UploadDialog version={version} onClose={close} onDone={(item) => {
          list.reload();
          setDialog(item.compatible ? { type: "restore", backup: item, uploaded: true } : null);
          if (!item.compatible) toast(`Arquivo guardado, mas é da versão ${item.schema_version}. Atualize o sistema para a mesma versão antes de restaurar.`, "error");
        }} />
      )}
      {dialog?.type === "restore" && (
        <RestoreDialog backup={dialog.backup} uploaded={dialog.uploaded} onClose={close} onDone={(result) => {
          close();
          toast("Dados restaurados. Um backup do estado anterior foi guardado.");
          if (result.session_kept) { list.reload(); profile.reload(); } else location.replace("/");
        }} />
      )}
      {dialog?.type === "delete" && (
        <DeleteDialog backup={dialog.backup} onClose={close} onDone={() => { close(); list.reload(); toast("Backup excluído."); }} />
      )}
    </div>
  );
}

function ScheduleCard({ settings, onSaved }) {
  const toast = useToast();
  const [form, setForm] = useState(settings);
  const [busy, setBusy] = useState(false);
  const changed = form.enabled !== settings.enabled || form.hour !== settings.hour || form.keep !== settings.keep;

  const save = async () => {
    setBusy(true);
    try {
      await api(`${BASE}/agenda`, { method: "PUT", body: { enabled: form.enabled, hour: form.hour, keep: form.keep } });
      toast(form.enabled ? `Backup automático todo dia às ${String(form.hour).padStart(2, "0")}h.` : "Backup automático desligado.");
      onSaved();
    } catch (failure) {
      toast(failure.message, "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title="Backup automático" description="Um por dia, no horário de Brasília."
      action={<CalendarClock size={20} className="subtle" aria-hidden="true" />}>
      <div className="stack">
        <div className="pref-row backup-switch">
          <label htmlFor="backup-enabled" className="grow">
            <strong>Fazer backup todos os dias</strong>
            <span>Recomendado. Leva poucos segundos e não interrompe o uso.</span>
          </label>
          <input id="backup-enabled" type="checkbox" role="switch" className="switch" checked={form.enabled}
            onChange={(event) => setForm({ ...form, enabled: event.target.checked })} />
        </div>
        <div className="form-grid">
          <Field label="Horário">
            <select className="select" value={form.hour} disabled={!form.enabled}
              onChange={(event) => setForm({ ...form, hour: Number(event.target.value) })}>
              {Array.from({ length: 24 }, (_, hour) => <option key={hour} value={hour}>{String(hour).padStart(2, "0")}:00</option>)}
            </select>
          </Field>
          <Field label="Guardar as últimas">
            <select className="select" value={form.keep} onChange={(event) => setForm({ ...form, keep: Number(event.target.value) })}>
              {[...new Set([...KEEP, settings.keep])].sort((a, b) => a - b).map((keep) => <option key={keep} value={keep}>{keep} backups</option>)}
            </select>
          </Field>
        </div>
        {form.keep < settings.keep && <p className="subtle">Os backups automáticos mais antigos que passarem do limite serão excluídos ao salvar.</p>}
        <div><Button variant="primary" size="sm" loading={busy} disabled={!changed} onClick={save}>Salvar agenda</Button></div>
      </div>
    </Card>
  );
}

function CreateDialog({ onClose, onDone }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async (event) => {
    event.preventDefault();
    const note = new FormData(event.currentTarget).get("note").trim();
    setBusy(true);
    setError("");
    try {
      onDone(await api(BASE, { method: "POST", body: { note: note || null } }));
    } catch (failure) {
      setError(failure.message);
      setBusy(false);
    }
  };
  return (
    <Dialog title="Fazer backup agora" onClose={onClose}
      footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" type="submit" form="backup-form" loading={busy} icon={DatabaseBackup}>Fazer backup</Button></>}>
      <form id="backup-form" className="stack" onSubmit={submit}>
        {error && <div className="callout danger" role="alert">{error}</div>}
        <p>O backup guarda o estado atual de todos os grupos, pessoas, carteiras e clientes. Ele fica na lista até você excluir.</p>
        <Field label="Observação (opcional)" hint="Ex.: antes da migração para o servidor novo.">
          <input className="input" name="note" maxLength={200} autoFocus />
        </Field>
      </form>
    </Dialog>
  );
}

function UploadDialog({ version, onClose, onDone }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const file = form.get("file");
    const note = form.get("note").trim();
    if (!file?.size) { setError("Escolha o arquivo de backup."); return; }
    if (file.size > 50 * 1024 * 1024) { setError("O arquivo passa de 50 MB."); return; }
    setBusy(true);
    setError("");
    try {
      const query = note ? `?${new URLSearchParams({ note })}` : "";
      onDone(await api(`${BASE}/enviar${query}`, { method: "POST", file }));
    } catch (failure) {
      setError(failure.message);
      setBusy(false);
    }
  };
  return (
    <Dialog title="Enviar arquivo de backup" onClose={onClose}
      footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" type="submit" form="upload-form" loading={busy} icon={HardDriveUpload}>Enviar e conferir</Button></>}>
      <form id="upload-form" className="stack" onSubmit={submit}>
        {error && <div className="callout danger" role="alert">{error}</div>}
        <p>Use para migrar de servidor ou recuperar um backup guardado fora. O arquivo é conferido e entra na lista; nada é alterado até você confirmar a restauração.</p>
        <Field label="Arquivo (.json.gz)" hint={`O sistema está na versão ${version} do banco. O backup precisa ser da mesma versão.`}>
          <input className="input" type="file" name="file" accept=".gz,.json,application/gzip,application/json" required />
        </Field>
        <Field label="Observação (opcional)">
          <input className="input" name="note" maxLength={200} placeholder="Ex.: backup do servidor antigo" />
        </Field>
      </form>
    </Dialog>
  );
}

function RestoreDialog({ backup, uploaded, onClose, onDone }) {
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const ready = confirm.trim().toUpperCase() === "RESTAURAR";
  const submit = async (event) => {
    event.preventDefault();
    if (!ready) return;
    setBusy(true);
    setError("");
    try {
      onDone(await api(`${BASE}/${backup.id}/restaurar`, { method: "POST", body: { confirm: "RESTAURAR" } }));
    } catch (failure) {
      setError(failure.message);
      setBusy(false);
    }
  };
  const { summary } = backup;
  return (
    <Dialog title={uploaded ? "Arquivo conferido. Restaurar agora?" : "Restaurar este backup?"} onClose={busy ? () => {} : onClose}
      footer={<><Button onClick={onClose} disabled={busy}>{uploaded ? "Restaurar depois" : "Cancelar"}</Button><Button variant="danger" type="submit" form="restore-form" loading={busy} disabled={!ready} icon={ArchiveRestore}>Restaurar dados</Button></>}>
      <form id="restore-form" className="stack" onSubmit={submit}>
        {error && <div className="callout danger" role="alert">{error}</div>}
        <dl className="kv">
          <dt>Backup de</dt><dd>{formatDateTime(when(backup))}</dd>
          <dt>Pessoas</dt><dd>{number.format(summary.people)} contadores e líderes · {number.format(summary.administrators)} administradores</dd>
          <dt>Grupos</dt><dd>{number.format(summary.groups)}</dd>
          <dt>Clientes</dt><dd>{number.format(summary.municipalities)} municípios · {number.format(summary.entities)} entidades · {number.format(summary.assignments)} atribuições</dd>
          <dt>Outros</dt><dd>{number.format(summary.notes)} anotações · {number.format(summary.notices)} avisos · {number.format(summary.requests)} solicitações</dd>
        </dl>
        <Callout tone="warning">
          Todos os dados atuais serão substituídos pelos deste backup, e todas as pessoas precisarão entrar de novo.
          Antes de restaurar, o sistema guarda automaticamente um backup do estado atual ("Antes de restaurar"), então dá para desfazer.
        </Callout>
        <Field label='Digite RESTAURAR para confirmar'>
          <input className="input mono" value={confirm} onChange={(event) => setConfirm(event.target.value)} autoComplete="off" autoFocus />
        </Field>
        {busy && <p className="subtle row"><ShieldAlert size={16} aria-hidden="true" /> Restaurando. Não feche esta página.</p>}
      </form>
    </Dialog>
  );
}

function DeleteDialog({ backup, onClose, onDone }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const remove = async () => {
    setBusy(true);
    try {
      await api(`${BASE}/${backup.id}`, { method: "DELETE" });
      onDone();
    } catch (failure) {
      toast(failure.message, "error");
      setBusy(false);
    }
  };
  return (
    <Dialog title="Excluir backup?" onClose={onClose}
      footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="danger" icon={Trash2} loading={busy} onClick={remove}>Excluir</Button></>}>
      <p>O backup de <strong>{formatDateTime(when(backup))}</strong> será apagado do servidor. Se você já baixou o arquivo, ele continua valendo.</p>
    </Dialog>
  );
}
