import argparse
import os
import re
import secrets
import stat
import subprocess
import tempfile
from pathlib import Path
from urllib.parse import urlsplit


ROOT = Path(__file__).resolve().parents[2]
SERVICE_SECRETS = ("postgres_password", "mvp_db_password", "auth_db_password")


def command(*args):
    try:
        return subprocess.run(args, cwd=ROOT, check=True, capture_output=True, text=True).stdout.strip()
    except (OSError, subprocess.CalledProcessError) as exc:
        raise ValueError(f"Não foi possível confirmar a configuração local com {args[0]}.") from exc


def require_new_stack(stack):
    endpoint = os.environ.get("DOCKER_HOST")
    if not endpoint or os.environ.get("DOCKER_CONTEXT"):
        endpoint = command("docker", "context", "inspect", "--format", "{{.Endpoints.docker.Host}}")
    if not endpoint.startswith("unix:///"):
        raise ValueError("Selecione o Docker Engine local no Ubuntu.")
    existing = command("docker", "ps", "-aq", "--filter", f"label=com.docker.compose.project={stack}")
    volumes = command("docker", "volume", "ls", "-q", "--filter", f"label=com.docker.compose.project={stack}")
    volume_names = command("docker", "volume", "ls", "-q").splitlines()
    if existing or volumes or f"{stack}_postgres_data" in volume_names:
        raise ValueError("Já há contêiner ou volume desse projeto. Preserve os segredos do ambiente existente.")


def operator_directory(path, *, private=False):
    path.mkdir(mode=0o700, exist_ok=True)
    attributes = path.lstat()
    mode = stat.S_IMODE(attributes.st_mode)
    if not stat.S_ISDIR(attributes.st_mode) or attributes.st_uid != os.getuid() or mode & 0o022:
        raise ValueError(f"O diretório precisa pertencer ao operador e bloquear gravação por terceiros: {path}")
    if private and mode != 0o700:
        raise ValueError(f"O diretório de configuração precisa ter modo 0700: {path}")


def preserved_file(path, mode):
    try:
        attributes = path.lstat()
    except FileNotFoundError:
        return False
    if not stat.S_ISREG(attributes.st_mode) or attributes.st_uid != os.getuid() or stat.S_IMODE(attributes.st_mode) != mode:
        raise ValueError(f"Arquivo existente incompatível com o modo {mode:04o}: {path}")
    return True


def publish(path, content, mode):
    with tempfile.NamedTemporaryFile(dir=path.parent, encoding="ascii", mode="w", delete=False) as target:
        temp = Path(target.name)
        try:
            target.write(content)
            target.flush()
            os.fchmod(target.fileno(), mode)
            os.link(temp, path)
        finally:
            temp.unlink()


def pilot_origin(value):
    if not re.fullmatch(r"https://[A-Za-z0-9.-]+(?::[0-9]+)?", value):
        raise ValueError("Informe a origem HTTPS do piloto sem caminho, credenciais ou barra final.")
    url = urlsplit(value)
    host = url.hostname
    if not host or "." not in host or any(not label or label.startswith("-") or label.endswith("-")
                                         for label in host.split(".")) or url.port == 0:
        raise ValueError("Informe um hostname DNS válido e, se necessário, uma porta HTTPS válida.")
    return f"https://{host}" + (f":{url.port}" if url.port not in (None, 443) else "")


def prepare(stack, port, generate_admin, public_origin=""):
    public_origin = pilot_origin(public_origin) if public_origin else ""
    home = Path.home().resolve(strict=True)
    data_dir = home / ".local/share"
    application_dir = data_dir / "naap-monitor"
    setup = application_dir / stack
    secret_dir = setup / "secrets"
    if not re.fullmatch(r"/[A-Za-z0-9_./-]+", str(setup)):
        raise ValueError("O caminho da configuração precisa ser absoluto e sem espaços ou caracteres de shell.")
    require_new_stack(stack)
    revision = command("git", "rev-parse", "--short=12", "HEAD")
    values = {"NAAP_STACK": stack, "NAAP_HTTP_PORT": str(port), "NAAP_APP_IMAGE": f"naap-monitor:{revision}",
              "NAAP_SECRET_DIR": str(secret_dir), "NAAP_PUBLIC_ORIGIN": public_origin}
    template = (ROOT / ".env.example").read_text(encoding="utf-8")
    lines = []
    for line in template.splitlines():
        key, separator, default = line.partition("=")
        if separator and not key.startswith("#"):
            lines.append(f"{key}={values.get(key, default)}\n")
    env_text = "".join(lines)
    os.umask(0o077)
    for path in (home, data_dir.parent, data_dir):
        operator_directory(path)
    for path in (application_dir, setup, secret_dir):
        operator_directory(path, private=True)
    env_file = setup / ".env.production"
    has_env = preserved_file(env_file, 0o600)
    if has_env and env_file.read_text(encoding="ascii") != env_text:
        raise ValueError(f"A configuração já existe com outros parâmetros. Revise o arquivo sem recriá-lo: {env_file}")

    files = [(secret_dir / name, 0o444) for name in SERVICE_SECRETS]
    admin_file = setup / "first_admin_password"
    if generate_admin:
        files.append((admin_file, 0o600))
    missing = []
    for path, mode in files:
        if not preserved_file(path, mode):
            missing.append((path, mode))
        elif not re.fullmatch(rb"[0-9a-f]{64}\n?", path.read_bytes()):
            raise ValueError(f"O segredo existente tem formato incompatível: {path}")
    for path, mode in missing:
        publish(path, secrets.token_hex(32) + "\n", mode)
    if not has_env:
        publish(env_file, env_text, 0o600)
    print(f"Configuração: {env_file}")
    print(f"Segredos dos serviços: {secret_dir}")
    if generate_admin:
        print(f"Senha inicial temporária: {admin_file}")


def main():
    parser = argparse.ArgumentParser(description="Prepara a configuração e os segredos de uma instalação nova no Ubuntu.")
    parser.add_argument("--stack", default="naap-monitor-vps")
    parser.add_argument("--port", type=int, default=8010)
    parser.add_argument("--public-origin", default="", help="Origem HTTPS do piloto, sem caminho.")
    parser.add_argument("--generate-admin-password", action="store_true")
    args = parser.parse_args()
    if os.name != "posix":
        parser.error("Execute no terminal do servidor Ubuntu.")
    if not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,47}", args.stack) or not 1024 <= args.port <= 65535:
        parser.error("Use um nome de projeto Compose válido e uma porta entre 1024 e 65535.")
    try:
        prepare(args.stack, args.port, args.generate_admin_password, args.public_origin)
    except (OSError, ValueError) as exc:
        parser.error(str(exc))


if __name__ == "__main__":
    main()
