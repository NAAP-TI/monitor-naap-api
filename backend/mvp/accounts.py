import hashlib
import hmac
import os
import re
import secrets
from pathlib import Path

import psycopg

USERNAME_PATTERN = re.compile(r"[a-z0-9][a-z0-9._-]{2,63}\Z")
PASSWORD_COST = 2**17


def connection(user: str, secret_file: str):
    password = Path(os.environ[secret_file]).read_text(encoding="utf-8").strip()
    return psycopg.connect(
        host=os.environ.get("NAAP_MVP_DB_HOST", "postgres"),
        dbname=os.environ.get("NAAP_MVP_DB_NAME", "naap_monitor"),
        user=user,
        password=password,
        connect_timeout=5,
        options="-c statement_timeout=5000",
    )


def connect_api():
    return connection("naap_portfolio_api", "NAAP_AUTH_DB_PASSWORD_FILE")


def password_digest(password: str, salt: bytes) -> bytes:
    return hashlib.scrypt(
        password.encode("utf-8"), salt=salt, n=PASSWORD_COST, r=8, p=1,
        maxmem=192 * 1024 * 1024, dklen=32,
    )


def hash_password(password: str) -> str:
    salt = secrets.token_bytes(16)
    return f"scrypt-v1:{salt.hex()}:{password_digest(password, salt).hex()}"


def verify_password(password: str, stored: str | None) -> bool:
    # Run the same KDF for unknown users to avoid a fast path.
    if stored is None:
        password_digest(password, bytes(16))
        return False
    algorithm, salt, digest = stored.split(":")
    if algorithm != "scrypt-v1":
        return False
    return hmac.compare_digest(password_digest(password, bytes.fromhex(salt)), bytes.fromhex(digest))


def session_digest(token: str) -> str:
    return hashlib.sha256(token.encode("ascii")).hexdigest()
