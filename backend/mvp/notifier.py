"""Monitor das carteiras e envio de notificações.

Roda dentro da API (tarefas asyncio iniciadas no lifespan do FastAPI):
- coleta: consulta o PNCP para os municípios e entidades das carteiras e grava em naap_auth.pncp_record;
  o banco gera os alertas (novas licitações, alterações, prazos, contratos) para quem atende o cliente;
- entrega: envia a fila de alertas por e-mail, Telegram, Slack e WhatsApp, agrupando por pessoa e canal;
- Telegram: escuta o bot para vincular o chat de quem clicou em "Conectar" no perfil.

Credenciais dos canais ficam em arquivos JSON no diretório NAAP_NOTIFICATIONS_DIR
(infrastructure/secrets/mvp/notifications/ montado somente leitura). Canal sem arquivo fica indisponível.
"""

import asyncio
import hashlib
import html
import json
import logging
import os
import re
import smtplib
import ssl
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation
from email.message import EmailMessage
from email.utils import formataddr, make_msgid, parseaddr
from pathlib import Path
from time import monotonic

import httpx
import psycopg
from psycopg.types.json import Jsonb

from . import accounts, pncp
from .auth import LINK_ORIGIN

log = logging.getLogger("naap.notifier")
BRT = timezone(timedelta(hours=-3), "BRT")  # Sem horário de verão desde 2019.
SECRETS = Path(os.environ.get("NAAP_NOTIFICATIONS_DIR", "/run/naap-notifications"))
CHANNELS = ("email", "telegram", "slack", "whatsapp")
COLLECT_EVERY = timedelta(minutes=max(5, int(os.environ.get("NAAP_NOTIFIER_COLLECT_MINUTES", "20"))))
OPEN_PROPOSALS_EVERY = timedelta(hours=6)
DELIVER_EVERY = 20
PNCP_PACE = 0.4
MAX_PAGES = 20
MAX_LISTED = 8
LOCK = "naap-notifier-collect"

status = {"last_collect_at": None, "last_collect_error": None, "running": False}
_state = {"open_proposals_at": None, "telegram_offset": None, "telegram_bot": None, "collect_skipped": False,
          "last_collect": {}, "last_delivery": {}}
JOBS = {"coleta": ("pncp-coleta", "last_collect"), "entrega": ("notificacoes-envio", "last_delivery")}


class DeliveryError(Exception):
    pass


# ---------- Banco ----------

def connect():
    auth_secret = accounts.read_secret("NAAP_AUTH_DB_PASSWORD_FILE")
    cache_secret = accounts.read_secret("NAAP_MVP_DB_PASSWORD_FILE")
    password = hashlib.sha256(f"naap-notifier-v1:{auth_secret}:{cache_secret}".encode()).hexdigest()
    return accounts.connect("naap_notifier", password)


def db_value(sql, *params):
    with connect() as db:
        return db.execute(sql, params).fetchone()[0]


async def db(sql, *params):
    return await asyncio.to_thread(db_value, sql, *params)


# ---------- Configuração dos canais ----------

REQUIRED = {
    "email": ("host", "sender"),
    "telegram": ("token",),
    "slack": ("token",),
    "whatsapp": ("token", "phone_number_id", "template"),
}


def channel_config(name: str) -> dict | None:
    """Lê o JSON do canal a cada uso: trocar a credencial não exige reiniciar a API."""
    path = SECRETS / f"{name}.json"
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None
    if not isinstance(data, dict) or not all(isinstance(data.get(key), str) and data[key].strip() for key in REQUIRED[name]):
        log.warning("Arquivo %s incompleto: informe %s.", path.name, ", ".join(REQUIRED[name]))
        return None
    return data


def available() -> dict:
    return {name: channel_config(name) is not None for name in CHANNELS}


# ---------- Mensagens ----------

def absolute(link: str | None) -> str | None:
    if not link:
        return None
    if link.startswith("https://"):
        return link
    return LINK_ORIGIN + link if LINK_ORIGIN else None


PNCP_PURCHASE = re.compile(r"https://pncp\.gov\.br/app/editais/([A-Z0-9]{12}[0-9]{2})/([0-9]{4})/([0-9]{1,10})")


def review_link(link: str | None) -> str | None:
    """Ficha de pontos de atenção da licitação (página da SPA) a partir do link do PNCP gravado no alerta."""
    match = PNCP_PURCHASE.fullmatch(link or "")
    return absolute(f"/licitacoes/ficha/{match[1]}/{match[2]}/{int(match[3])}") if match else None


def subject_of(items: list[dict]) -> str:
    if len(items) == 1:
        return items[0]["title"]
    kinds = {item["topic"] for item in items}
    if kinds == {"publications"}:
        return f"{len(items)} novas licitações na sua carteira"
    return f"{len(items)} alertas da sua carteira"


def plain_text(items: list[dict], *, links: bool = True, limit: int = MAX_LISTED) -> str:
    lines = []
    for item in items[:limit]:
        lines.append(item["title"])
        if item["body"]:
            lines.append(shorten(item["body"], 400))
        link = absolute(item["link"])
        if links and link:
            lines.append(link)
        review = review_link(item["link"])
        if links and review:
            lines.append(f"Pontos de atenção: {review}")
        lines.append("")
    if len(items) > limit:
        lines.append(f"E mais {len(items) - limit} alerta(s) no NAAP Monitor.")
    return "\n".join(lines).strip()


def shorten(text: str, size: int) -> str:
    text = re.sub(r"\s+", " ", text or "").strip()
    return text if len(text) <= size else text[: size - 1].rstrip() + "…"


def email_html(items: list[dict], limit: int = 25) -> str:
    blocks = []
    for item in items[:limit]:
        link = absolute(item["link"])
        title = html.escape(item["title"])
        if link:
            title = f'<a href="{html.escape(link)}" style="color:#743756">{title}</a>'
        blocks.append(
            '<tr><td style="padding:14px 0;border-top:1px solid #ece4e9">'
            f'<div style="font-weight:700;font-size:15px">{title}</div>'
            f'<div style="color:#5e4d5a;font-size:14px;margin-top:4px">{html.escape(shorten(item["body"], 600))}</div>'
            + (f'<div style="margin-top:8px;font-size:13px"><a href="{html.escape(review)}" style="color:#91476d;'
               'font-weight:700">Ver pontos de atenção &rarr;</a></div>' if (review := review_link(item["link"])) else "")
            + "</td></tr>"
        )
    more = f'<p style="color:#7a6976">E mais {len(items) - limit} alerta(s) no NAAP Monitor.</p>' if len(items) > limit else ""
    return (
        '<div style="font-family:Segoe UI,Arial,sans-serif;color:#2a1724;max-width:640px">'
        '<p style="font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:#91476d;font-weight:700">NAAP Monitor</p>'
        f'<table style="width:100%;border-collapse:collapse">{"".join(blocks)}</table>{more}'
        '<p style="font-size:12px;color:#7a6976;margin-top:24px">Você recebe este e-mail porque ativou as notificações '
        "da sua carteira no NAAP Monitor. Para desativar, acesse Meu perfil &gt; Notificações.</p></div>"
    )


# ---------- Envio por canal ----------

def _smtp_send(config: dict, address: str, items: list[dict]):
    message = EmailMessage()
    name, sender = parseaddr(config["sender"])
    message["From"] = formataddr((name or "NAAP Monitor", sender))
    message["To"] = address
    message["Subject"] = "NAAP Monitor · " + subject_of(items)
    message["Message-ID"] = make_msgid(domain=sender.rpartition("@")[2] or None)
    message.set_content(plain_text(items, limit=25) + "\n\nPara desativar, acesse Meu perfil > Notificações.")
    message.add_alternative(email_html(items), subtype="html")
    security = config.get("security", "starttls")
    port = int(config.get("port") or (465 if security == "ssl" else 587))
    context = ssl.create_default_context()
    try:
        if security == "ssl":
            server = smtplib.SMTP_SSL(config["host"], port, timeout=20, context=context)
        else:
            server = smtplib.SMTP(config["host"], port, timeout=20)
        with server:
            if security == "starttls":
                server.starttls(context=context)
            if config.get("username"):
                server.login(config["username"], config.get("password", ""))
            server.send_message(message)
    except smtplib.SMTPRecipientsRefused as exc:
        raise DeliveryError("O servidor de e-mail recusou o endereço de destino.") from exc
    except smtplib.SMTPAuthenticationError as exc:
        raise DeliveryError("Falha de autenticação no servidor de e-mail (confira smtp em notifications).") from exc
    except (smtplib.SMTPException, OSError) as exc:
        raise DeliveryError(f"Falha no servidor de e-mail: {type(exc).__name__}.") from exc


async def send_email(config, address, items):
    await asyncio.to_thread(_smtp_send, config, address, items)


async def post_json(url, payload, *, headers=None):
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(20, connect=8), follow_redirects=False) as client:
            response = await client.post(url, json=payload, headers=headers or {})
    except httpx.HTTPError as exc:
        raise DeliveryError(f"Falha de conexão com o serviço ({type(exc).__name__}).") from exc
    try:
        data = response.json()
    except ValueError:
        data = {}
    return response.status_code, data if isinstance(data, dict) else {}


def telegram_html(items: list[dict]) -> str:
    parts = []
    for item in items[:MAX_LISTED]:
        link = absolute(item["link"])
        title = html.escape(item["title"])
        review = review_link(item["link"])
        parts.append(f'<b>{title}</b>\n{html.escape(shorten(item["body"], 350))}'
                     + (f'\n<a href="{html.escape(link)}">Abrir</a>' if link else "")
                     + (f' · <a href="{html.escape(review)}">Pontos de atenção</a>' if review else ""))
    if len(items) > MAX_LISTED:
        parts.append(f"E mais {len(items) - MAX_LISTED} alerta(s) no NAAP Monitor.")
    return "\n\n".join(parts)[:4000]


async def telegram_call(config, method, payload):
    status_code, data = await post_json(f"https://api.telegram.org/bot{config['token']}/{method}", payload)
    if not data.get("ok"):
        description = shorten(str(data.get("description") or f"HTTP {status_code}"), 200)
        raise DeliveryError(f"Telegram recusou o envio: {description}")
    return data.get("result")


async def send_telegram(config, address, items):
    await telegram_call(config, "sendMessage", {
        "chat_id": address, "text": telegram_html(items), "parse_mode": "HTML", "disable_web_page_preview": True,
    })


def slack_text(items: list[dict]) -> str:
    def escape(text):
        return text.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")

    parts = []
    for item in items[:MAX_LISTED]:
        link = absolute(item["link"])
        title = f"<{link}|{escape(item['title'])}>" if link else escape(item["title"])
        parts.append(f"*{title}*\n{escape(shorten(item['body'], 350))}")
    if len(items) > MAX_LISTED:
        parts.append(f"_E mais {len(items) - MAX_LISTED} alerta(s) no NAAP Monitor._")
    return "\n\n".join(parts)


async def send_slack(config, address, items):
    status_code, data = await post_json("https://slack.com/api/chat.postMessage", {
        "channel": address, "text": slack_text(items), "unfurl_links": False, "unfurl_media": False,
    }, headers={"Authorization": f"Bearer {config['token']}"})
    if not data.get("ok"):
        raise DeliveryError(f"Slack recusou o envio: {data.get('error') or f'HTTP {status_code}'}")


def whatsapp_text(items: list[dict]) -> str:
    # Parâmetros de template não aceitam quebras de linha, tabulações nem 4+ espaços seguidos.
    if len(items) == 1:
        item = items[0]
        text = " · ".join(filter(None, [item["title"], shorten(item["body"], 500), absolute(item["link"])]))
    else:
        listed = " | ".join(shorten(item["title"], 140) for item in items[:5])
        extra = f" | e mais {len(items) - 5}" if len(items) > 5 else ""
        text = f"{subject_of(items)}: {listed}{extra}. Veja os detalhes no NAAP Monitor."
    return shorten(text, 1000)


async def send_whatsapp(config, address, items):
    version = config.get("api_version") or "v23.0"
    status_code, data = await post_json(
        f"https://graph.facebook.com/{version}/{config['phone_number_id']}/messages",
        {
            "messaging_product": "whatsapp", "to": address, "type": "template",
            "template": {
                "name": config["template"],
                "language": {"code": config.get("language") or "pt_BR"},
                "components": [{"type": "body", "parameters": [{"type": "text", "text": whatsapp_text(items)}]}],
            },
        },
        headers={"Authorization": f"Bearer {config['token']}"},
    )
    if status_code >= 300 or "error" in data:
        error = data.get("error") or {}
        raise DeliveryError(shorten(f"WhatsApp recusou o envio: {error.get('message') or f'HTTP {status_code}'}", 290))


SENDERS = {"email": send_email, "telegram": send_telegram, "slack": send_slack, "whatsapp": send_whatsapp}


async def deliver_once() -> int:
    claimed = await db("SELECT naap_auth.notifier_claim(%s)", 150)
    groups = defaultdict(list)
    for item in claimed:
        groups[(item["username"], item["channel"], item["address"])].append(item)
    results = []
    for (_user, channel, address), items in groups.items():
        error = None
        config = channel_config(channel)
        if config is None:
            error = "Canal ainda não configurado no servidor."
        else:
            try:
                await SENDERS[channel](config, address, items)
            except DeliveryError as exc:
                error = str(exc)
            except Exception:  # noqa: BLE001 - uma falha não pode derrubar a fila inteira.
                log.exception("Falha inesperada ao enviar por %s.", channel)
                error = "Falha inesperada no envio."
        results.extend({"alert_id": item["alert_id"], "channel": channel, "ok": error is None, "error": error}
                       for item in items)
    if results:
        await db("SELECT naap_auth.notifier_report(%s)::text", Jsonb(results))
    _state["last_delivery"] = {"sent": sum(item["ok"] for item in results),
                               "failed": sum(not item["ok"] for item in results)}
    return len(groups)


# ---------- Coleta no PNCP ----------

def moment(raw: str | None) -> str | None:
    """Datas do PNCP vêm sem fuso (horário de Brasília)."""
    if not raw:
        return None
    try:
        parsed = datetime.fromisoformat(raw)
    except ValueError:
        try:
            parsed = datetime.combine(date.fromisoformat(raw[:10]), datetime.min.time())
        except ValueError:
            return None
    return (parsed if parsed.tzinfo else parsed.replace(tzinfo=BRT)).isoformat()


def brl(raw: str | None) -> str | None:
    try:
        value = Decimal(raw)
    except (TypeError, InvalidOperation):
        return None
    text = f"{value:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")
    return f"R$ {text}"


def short_date(raw: str | None) -> str | None:
    stamp = moment(raw)
    return datetime.fromisoformat(stamp).astimezone(BRT).strftime("%d/%m %H:%M") if stamp else None


def purchase_record(item: dict) -> dict:
    deadline = short_date(item.get("deadline"))
    summary = " · ".join(filter(None, [
        item.get("modality"), shorten(item["title"], 300), brl(item.get("value")) and f"Estimado {brl(item.get('value'))}",
        deadline and f"Propostas até {deadline}",
    ]))
    return {
        "kind": "compra", "control": item["id"], "cnpj": item["cnpj"], "ibge": item.get("ibge"),
        "title": shorten(item["title"], 2000), "status": item.get("status"), "published": moment(item.get("published")),
        "updated": moment(item.get("updated")), "deadline": moment(item.get("deadline")), "summary": summary,
        "link": item.get("portal_url"),
        "snapshot": {**item, "summary": summary, "link": item.get("portal_url")},
    }


def contract_record(item: dict) -> dict:
    summary = " · ".join(filter(None, [
        item.get("kind"), shorten(item["title"], 300), item.get("supplier") and f"Fornecedor: {item['supplier']}",
        brl(item.get("value")) and f"Valor {brl(item.get('value'))}",
        item.get("ends") and f"Vigência até {item['ends'][:10]}",
    ]))
    return {
        "kind": "contrato", "control": item["id"], "cnpj": item["cnpj"], "ibge": item.get("ibge"),
        "title": shorten(item["title"], 2000), "status": None, "published": moment(item.get("published")),
        "updated": moment(item.get("updated")), "deadline": None, "summary": summary, "link": item.get("portal_url"),
        "snapshot": {**item, "summary": summary, "link": item.get("portal_url")},
    }


async def pages(url, params, *, contracts=False):
    """Percorre as páginas de uma consulta. Uma falha interrompe só esta consulta."""
    collected = []
    page, total = 1, 1
    while page <= min(total, MAX_PAGES):
        await asyncio.sleep(PNCP_PACE)
        items, total = await pncp.fetch_monitor_page(url, {**params, "pagina": page}, contracts=contracts)
        collected.extend(items)
        page += 1
    return collected


def valid_ibge(code):
    return isinstance(code, str) and re.fullmatch(r"[0-9]{7}", code)


async def ingest(records):
    clean = [r for r in records if re.fullmatch(r"[A-Z0-9]{12}[0-9]{2}", r["cnpj"] or "")]
    for record in clean:
        if not valid_ibge(record["ibge"]):
            record["ibge"] = None
    raised = 0
    for start in range(0, len(clean), 50):
        raised += await db("SELECT naap_auth.notifier_ingest(%s)", Jsonb(clean[start:start + 50]))
    return raised


async def collect_purchases(scope: dict, start: date, end: date) -> int:
    records = []
    for modality in pncp.ALL_MODALITIES:
        params = {"dataInicial": start.strftime("%Y%m%d"), "dataFinal": end.strftime("%Y%m%d"),
                  "codigoModalidadeContratacao": modality, "tamanhoPagina": 50, **scope}
        try:
            records += [purchase_record(item) for item in await pages(pncp.UPDATES_URL, params)]
        except pncp.PncpError as exc:
            log.warning("PNCP (atualizações, modalidade %s, %s): %s", modality, scope, exc)
    return await ingest(records)


async def collect_open_proposals(scope: dict, end: date) -> int:
    params = {"dataFinal": (end + timedelta(days=60)).strftime("%Y%m%d"), "tamanhoPagina": 50, **scope}
    records = []
    try:
        records = [purchase_record(item) for item in await pages(pncp.OPEN_PROPOSALS_URL, params)]
    except pncp.PncpError:
        # Algumas versões da API exigem a modalidade nesta consulta.
        for modality in pncp.ALL_MODALITIES:
            try:
                records += [purchase_record(item) for item in await pages(
                    pncp.OPEN_PROPOSALS_URL, {**params, "codigoModalidadeContratacao": modality})]
            except pncp.PncpError as exc:
                log.warning("PNCP (propostas abertas, modalidade %s, %s): %s", modality, scope, exc)
    return await ingest(records)


async def collect_contracts(cnpj: str, start: date, end: date) -> int:
    params = {"dataInicial": start.strftime("%Y%m%d"), "dataFinal": end.strftime("%Y%m%d"),
              "cnpjOrgao": cnpj, "tamanhoPagina": 50}
    try:
        records = [contract_record(item) for item in await pages(pncp.CONTRACTS_URL, params, contracts=True)]
    except pncp.PncpError as exc:
        log.warning("PNCP (contratos, %s): %s", cnpj, exc)
        return 0
    return await ingest(records)


def try_lock():
    connection = connect()
    if connection.execute("SELECT pg_try_advisory_lock(hashtextextended(%s, 0))", (LOCK,)).fetchone()[0]:
        return connection
    connection.close()
    return None


async def collect_once() -> int:
    lock = await asyncio.to_thread(try_lock)
    if lock is None:
        _state["collect_skipped"] = True
        return 0  # Outra instância da API está coletando.
    _state["collect_skipped"] = False
    status["running"] = True
    try:
        targets = await db("SELECT naap_auth.notifier_targets()")
        end = datetime.now(BRT).date()
        start = end - timedelta(days=1)
        now = datetime.now(BRT)
        open_due = not _state["open_proposals_at"] or now - _state["open_proposals_at"] > OPEN_PROPOSALS_EVERY
        scopes = ([{"codigoMunicipioIbge": code} for code in targets["cities"] if valid_ibge(code)]
                  + [{"cnpj": cnpj} for cnpj in targets["entities"]])
        raised = 0
        for scope in scopes:
            raised += await collect_purchases(scope, start, end)
            if open_due:
                raised += await collect_open_proposals(scope, end)
        for cnpj in targets["contracts"]:
            raised += await collect_contracts(cnpj, start, end)
        if open_due:
            _state["open_proposals_at"] = now
        raised += await db("SELECT naap_auth.notifier_deadlines()")
        await db("SELECT naap_auth.notifier_housekeeping()::text")
        status.update(last_collect_at=datetime.now(timezone.utc).isoformat(), last_collect_error=None)
        _state["last_collect"] = {"targets": len(scopes) + len(targets["contracts"]), "alerts": raised}
        log.info("Monitor: %s alvo(s), %s alerta(s) novos.", len(scopes) + len(targets["contracts"]), raised)
        return raised
    finally:
        status["running"] = False
        await asyncio.to_thread(lock.close)


# ---------- Telegram: vínculo do chat ----------

async def telegram_bot() -> str | None:
    config = channel_config("telegram")
    if config is None:
        return None
    if _state["telegram_bot"] is None:
        try:
            _state["telegram_bot"] = (await telegram_call(config, "getMe", {}))["username"]
        except (DeliveryError, KeyError, TypeError):
            return None
    return _state["telegram_bot"]


async def telegram_once(config):
    payload = {"timeout": 25, "allowed_updates": ["message"]}
    if _state["telegram_offset"] is not None:
        payload["offset"] = _state["telegram_offset"]
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(40, connect=8)) as client:
            response = await client.post(f"https://api.telegram.org/bot{config['token']}/getUpdates", json=payload)
        data = response.json()
    except (httpx.HTTPError, ValueError) as exc:
        raise DeliveryError("Falha ao consultar o Telegram.") from exc
    if not data.get("ok"):
        raise DeliveryError(f"Telegram: {data.get('description')}")
    for update in data.get("result", []):
        _state["telegram_offset"] = update["update_id"] + 1
        message = update.get("message") or {}
        chat = (message.get("chat") or {}).get("id")
        text = (message.get("text") or "").strip()
        if chat is None:
            continue
        match = re.fullmatch(r"/start(?:@\w+)?\s+([A-Za-z0-9_-]{16,64})", text)
        person = await db("SELECT naap_auth.notifier_telegram_link(%s, %s)", match[1], str(chat)) if match else None
        if person:
            reply = (f"Pronto, {person.split('·')[0].strip()}! Este chat vai receber os alertas da sua carteira "
                     "do NAAP Monitor. Para desligar, acesse Meu perfil > Notificações.")
        elif match:
            reply = "Este código expirou ou já foi usado. Gere outro em Meu perfil > Notificações > Telegram."
        else:
            reply = "Olá! Para receber alertas, abra o NAAP Monitor em Meu perfil > Notificações e clique em Conectar Telegram."
        try:
            await telegram_call(config, "sendMessage", {"chat_id": chat, "text": reply})
        except DeliveryError as exc:
            log.warning("%s", exc)


# ---------- Laços ----------

async def report_job(name, started, error=None):
    """Última execução de cada laço para a central técnica do administrador (naap_auth.job_run, migração 0038)."""
    job, detail = JOBS[name]
    if name == "coleta" and _state["collect_skipped"] and error is None:
        return  # Outra instância coletou; quem registra é ela.
    try:
        await db("SELECT naap_auth.job_report(%s, %s, %s, %s, %s)::text", job, error is None,
                 int((monotonic() - started) * 1000), error, Jsonb(_state[detail] if error is None else {}))
    except psycopg.Error:
        pass  # Banco fora do ar: o próprio laço já registrou no log.


async def loop(name, step, interval_seconds):
    while True:
        started = monotonic()
        error = None
        try:
            await step()
        except asyncio.CancelledError:
            raise
        except psycopg.Error as exc:
            log.warning("%s: banco indisponível (%s).", name, exc.sqlstate or type(exc).__name__)
            error = "Banco indisponível."
            if name == "coleta":
                status["last_collect_error"] = error
        except Exception as exc:  # noqa: BLE001
            log.exception("%s falhou.", name)
            error = shorten(str(exc), 200) or type(exc).__name__
            if name == "coleta":
                status["last_collect_error"] = error
        await report_job(name, started, error)
        await asyncio.sleep(interval_seconds)


async def telegram_loop():
    while True:
        config = channel_config("telegram")
        if config is None:
            await asyncio.sleep(60)
            continue
        try:
            await telegram_once(config)
        except asyncio.CancelledError:
            raise
        except psycopg.Error:
            await asyncio.sleep(30)
        except Exception as exc:  # noqa: BLE001
            log.warning("Telegram: %s", exc)
            await asyncio.sleep(30)


def start() -> list[asyncio.Task]:
    if os.environ.get("NAAP_NOTIFIER", "1") == "0":
        log.info("Monitor de notificações desligado (NAAP_NOTIFIER=0).")
        return []
    logging.basicConfig(level=logging.INFO)
    return [
        asyncio.create_task(loop("coleta", collect_once, COLLECT_EVERY.total_seconds())),
        asyncio.create_task(loop("entrega", deliver_once, DELIVER_EVERY)),
        asyncio.create_task(telegram_loop()),
    ]
