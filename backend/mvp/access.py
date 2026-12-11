"""Cloudflare Access (Zero Trust) como segunda barreira para a Gestão pelo endereço do túnel.

Pelo endereço de NAAP_TUNNEL_ORIGIN o administrador geral só entra quando a requisição traz um token
do Cloudflare Access (cabeçalho Cf-Access-Jwt-Assertion) com assinatura válida da equipe configurada,
audiência da aplicação e e-mail listado em NAAP_ACCESS_ADMIN_EMAILS. Sem essas três variáveis, nada muda:
a Gestão continua só no acesso local/SSH. O login e a senha do administrador continuam obrigatórios.
"""

import logging
import os
import re

import jwt
from fastapi import Request

log = logging.getLogger("naap.access")


def _team(value: str) -> str:
    value = re.sub(r"^https://", "", value.strip()).rstrip("/")
    if value and not re.fullmatch(r"[a-z0-9-]+\.cloudflareaccess\.com", value):
        raise ValueError("NAAP_ACCESS_TEAM_DOMAIN deve ser <equipe>.cloudflareaccess.com.")
    return value


TEAM = _team(os.environ.get("NAAP_ACCESS_TEAM_DOMAIN", ""))
AUD = os.environ.get("NAAP_ACCESS_AUD", "").strip()
ADMIN_EMAILS = {item.strip().lower() for item in os.environ.get("NAAP_ACCESS_ADMIN_EMAILS", "").split(",") if item.strip()}
ENABLED = bool(TEAM and AUD and ADMIN_EMAILS)
_keys = jwt.PyJWKClient(f"https://{TEAM}/cdn-cgi/access/certs", cache_keys=True, lifespan=3600, timeout=5) if ENABLED else None


def verified_email(token: str) -> str | None:
    """E-mail do token do Access, se assinatura, emissor, audiência e validade conferirem."""
    try:
        key = _keys.get_signing_key_from_jwt(token).key
        claims = jwt.decode(token, key, algorithms=["RS256"], audience=AUD, issuer=f"https://{TEAM}",
                            options={"require": ["exp", "iat", "aud", "iss"]}, leeway=30)
    except (jwt.PyJWTError, OSError) as exc:
        log.warning("Token do Cloudflare Access recusado: %s", exc)
        return None
    email = str(claims.get("email", "")).strip().lower()
    return email or None


def tunnel_admin(request: Request) -> str | None:
    """E-mail autorizado a usar a Gestão pelo túnel nesta requisição, ou None."""
    if not ENABLED:
        return None
    if not hasattr(request.state, "access_admin"):
        token = request.headers.get("cf-access-jwt-assertion")
        email = verified_email(token) if token else None
        request.state.access_admin = email if email in ADMIN_EMAILS else None
    return request.state.access_admin
