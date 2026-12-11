"""Envia um e-mail de teste com a credencial dos alertas (notifications/email.json), sem passar pela API.

Uso no servidor:  python3 smtp-check.py <caminho do email.json> <destinatario>
Do PC, sem copiar o arquivo (PowerShell):
  Get-Content -Raw .\\infrastructure\\homolog\\smtp-check.py |
    ssh tinaap@192.168.15.5 'python3 - ~/naap-monitor-homolog/stack/secrets/notifications/email.json voce@exemplo.com'
"""

import json
import smtplib
import ssl
import sys
from email.message import EmailMessage


def main():
    if len(sys.argv) != 3:
        sys.exit("Uso: smtp-check.py <email.json> <destinatario>")
    config = json.load(open(sys.argv[1], encoding="utf-8"))
    message = EmailMessage()
    message["From"], message["To"], message["Subject"] = config["sender"], sys.argv[2], "Teste NAAP Monitor"
    message.set_content("Se chegou, a credencial de e-mail dos alertas está funcionando.")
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
    except smtplib.SMTPAuthenticationError:
        sys.exit("FALHOU: login ou chave SMTP recusados (confira username e password).")
    except smtplib.SMTPSenderRefused:
        sys.exit("FALHOU: remetente recusado (no Brevo, o sender precisa estar confirmado).")
    except (smtplib.SMTPException, OSError) as exc:
        sys.exit(f"FALHOU: {type(exc).__name__}: {exc}")
    print("ENVIADO: confira a caixa de entrada e o spam do destinatário.")


if __name__ == "__main__":
    main()
