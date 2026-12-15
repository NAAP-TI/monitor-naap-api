"""Cloudflare Access (Zero Trust) conferido pela própria aplicação no endereço do túnel.

Com NAAP_ACCESS_TEAM_DOMAIN e NAAP_ACCESS_AUD definidos, toda requisição pelo endereço de NAAP_TUNNEL_ORIGIN
precisa trazer o token do Cloudflare Access (cabeçalho Cf-Access-Jwt-Assertion) com assinatura da equipe,
audiência da aplicação e validade em dia; sem ele a resposta é 403 (falha fechada, mesmo que o Access seja
desligado por engano no painel). O administrador geral e a Gestão pelo túnel exigem ainda o e-mail do token
em NAAP_ACCESS_ADMIN_EMAILS. Sem essas variáveis nada muda: o túnel fica protegido só pelo login e a Gestão
continua só no acesso local/SSH. O login e a senha continuam obrigatórios em todos os casos.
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
if bool(TEAM) != bool(AUD):
    raise ValueError("Defina NAAP_ACCESS_TEAM_DOMAIN e NAAP_ACCESS_AUD juntos (ou nenhum dos dois).")
CONFIGURED = bool(TEAM and AUD)
ENABLED = CONFIGURED and bool(ADMIN_EMAILS)
_keys = jwt.PyJWKClient(f"https://{TEAM}/cdn-cgi/access/certs", cache_keys=True, lifespan=3600, timeout=5) if CONFIGURED else None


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


def tunnel_email(request: Request) -> str | None:
    """E-mail do token do Access desta requisição (conferido uma vez por requisição), ou None."""
    if not CONFIGURED:
        return None
    if not hasattr(request.state, "access_email"):
        token = request.headers.get("cf-access-jwt-assertion")
        request.state.access_email = verified_email(token) if token else None
    return request.state.access_email


def tunnel_admin(request: Request) -> str | None:
    """E-mail autorizado a usar a Gestão pelo túnel nesta requisição, ou None."""
    email = tunnel_email(request) if ENABLED else None
    return email if email in ADMIN_EMAILS else None
