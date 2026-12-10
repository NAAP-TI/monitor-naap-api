"""Install the tested revision of main into the existing private Compose stack."""

import gzip
import hashlib
import io
import json
import os
import re
import stat
import subprocess
import sys
import tarfile
import tempfile
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from pathlib import Path

REPO = "NAAP-TI/monitor-naap-api"
API = f"https://api.github.com/repos/{REPO}"
LIMIT = 32 * 1024 * 1024
SHA = re.compile(r"[0-9a-f]{40}")
HOST_CONFIG = {
    "infrastructure/compose.yaml": "compose.yaml",
    "infrastructure/compose.mvp.yaml": "compose.mvp.yaml",
    "backend/mvp/Dockerfile": "Dockerfile",
    "backend/mvp/Dockerfile.dockerignore": "Dockerfile.dockerignore",
    "infrastructure/auth/migrate.sh": "migrate.sh",
    "infrastructure/mvp/init.sh": "init.sh",
}
SOURCE_PATH = re.compile(
    r"(?:backend/mvp/(?:[a-z0-9_]+\.py|Dockerfile(?:\.dockerignore)?|requirements\.txt)|"
    r"frontend/(?:package(?:-lock)?\.json|index\.html|vite\.config\.js|public/[a-z0-9_-]+\.(?:svg|png|ico)|"
    r"src/(?:[a-z0-9_]+/){0,2}[A-Za-z0-9_-]+\.(?:jsx?|css))|"
    r"infrastructure/(?:compose(?:\.mvp)?\.yaml|mvp/init\.sh|"
    r"database/(?:migrate\.sql|migrations/[a-z0-9_]+\.sql)|auth/(?:migrate\.sh|[a-z0-9_]+\.sql)))"
)
SOURCE_DIRS = {"backend", "backend/mvp", "frontend", "frontend/public", "frontend/src", "frontend/src/components",
               "frontend/src/pages", "frontend/src/pages/admin", "frontend/src/styles", "frontend/src/tools",
               "infrastructure",
               "infrastructure/auth", "infrastructure/database", "infrastructure/database/migrations",
               "infrastructure/mvp"}


class DeploymentError(Exception):
    pass


class HTTPSRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if urllib.parse.urlsplit(newurl).scheme != "https":
            raise DeploymentError("O GitHub redirecionou para uma URL sem HTTPS.")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


class GitHub:
    def __init__(self, token):
        self.token = token
        self.opener = urllib.request.build_opener(HTTPSRedirect())

    def get(self, endpoint, limit=1024 * 1024):
        request = urllib.request.Request(API + endpoint, headers={
            "Accept": "application/vnd.github+json",
            "X-GitHub-Api-Version": "2026-03-10",
        })
        request.add_unredirected_header("Authorization", "Bearer " + self.token)
        with self.opener.open(request, timeout=30) as response:
            data = response.read(limit + 1)
        if len(data) > limit:
            raise DeploymentError("Resposta do GitHub acima do limite esperado.")
        return data

    def json(self, endpoint):
        return json.loads(self.get(endpoint))

    def main(self):
        revision = self.json("/git/ref/heads/main")["object"]["sha"]
        if not SHA.fullmatch(revision):
            raise DeploymentError("Identificador da revisão inválido.")
        return revision


def approved_run(github, revision):
    query = f"branch=main&event=push&head_sha={revision}&per_page=20"
    runs = github.json(f"/actions/workflows/homolog.yml/runs?{query}")["workflow_runs"]
    matching = (run for run in runs if run["head_sha"] == revision and run["event"] == "push"
                and run["head_branch"] == "main" and run["head_repository"]["full_name"].lower() == REPO.lower())
    newest = max(matching, key=lambda run: run["id"], default=None)
    if newest and newest["status"] == "completed" and newest["conclusion"] == "success":
        return newest
    return None


def workflow_run(github, environment):
    revision = environment.get("GITHUB_SHA", "")
    run_id = environment.get("GITHUB_RUN_ID", "")
    attempt = environment.get("GITHUB_RUN_ATTEMPT", "")
    if (environment.get("GITHUB_REPOSITORY", "").lower() != REPO.lower()
            or environment.get("GITHUB_EVENT_NAME") != "push" or environment.get("GITHUB_REF") != "refs/heads/main"
            or not SHA.fullmatch(revision) or not run_id.isdecimal() or not attempt.isdecimal()):
        raise DeploymentError("O deploy direto exige uma execução de push na main neste repositório.")
    run = github.json(f"/actions/runs/{int(run_id)}")
    if (run["id"] != int(run_id) or run["run_attempt"] != int(attempt) or run["head_sha"] != revision
            or run["head_branch"] != "main" or run["event"] != "push"
            or run["path"].split("@", 1)[0] != ".github/workflows/homolog.yml"
            or run["head_repository"]["full_name"].lower() != REPO.lower()):
        raise DeploymentError("A execução do GitHub não corresponde ao workflow de homologação.")
    return run


def download_release(github, run, revision, destination):
    name = f"homolog-{revision}-{run['run_attempt']}"
    artifacts = github.json(f"/actions/runs/{run['id']}/artifacts?name={name}")["artifacts"]
    matches = [item for item in artifacts if item["name"] == name and not item["expired"]]
    if len(matches) != 1:
        raise DeploymentError("Pacote da execução aprovada ausente ou ambíguo.")
    artifact = matches[0]
    binary = github.get(f"/actions/artifacts/{artifact['id']}/zip", limit=LIMIT)
    if artifact.get("digest") != "sha256:" + hashlib.sha256(binary).hexdigest():
        raise DeploymentError("A integridade do artefato diverge do registro do GitHub.")

    limits = {"revision": 41, "source.tar.gz": LIMIT}
    with zipfile.ZipFile(io.BytesIO(binary)) as bundle:
        items = bundle.infolist()
        if len(items) != len(limits) or {item.filename for item in items} != limits.keys():
            raise DeploymentError("O artefato contém arquivos inesperados.")
        if any(item.file_size > limits[item.filename] for item in items):
            raise DeploymentError("Arquivo do artefato acima do limite esperado.")
        if bundle.read("revision") != (revision + "\n").encode("ascii"):
            raise DeploymentError("O pacote pertence a outra revisão.")
        source = bundle.read("source.tar.gz")
    (destination / "source.tar.gz").write_bytes(source)


def normalize_source(source, destination, state):
    with gzip.open(source, "rb") as compressed:
        raw = compressed.read(LIMIT + 1)
    if len(raw) > LIMIT:
        raise DeploymentError("O pacote descompactado ultrapassa o limite da homologação.")
    seen = set()
    verified = set()
    total = 0
    with tarfile.open(fileobj=io.BytesIO(raw)) as archive, destination.open("wb") as output, \
            gzip.GzipFile(fileobj=output, mode="wb", filename="", mtime=0) as compressed, \
            tarfile.open(fileobj=compressed, mode="w|", format=tarfile.USTAR_FORMAT) as normalized:
        for member in archive:
            name = member.name
            total += member.size
            if (name in seen or len(seen) >= 512 or member.mode & 0o7000 or member.issparse()
                    or member.size < 0 or total > LIMIT):
                raise DeploymentError("Estrutura inesperada no pacote da aplicação.")
            seen.add(name)
            if member.isdir() and name in SOURCE_DIRS:
                continue
            if member.type not in (tarfile.REGTYPE, tarfile.AREGTYPE) or not SOURCE_PATH.fullmatch(name):
                raise DeploymentError("Caminho ou tipo de arquivo fora do pacote autorizado.")
            with archive.extractfile(member) as contents:
                data = contents.read()
            if name in HOST_CONFIG:
                expected = (state / HOST_CONFIG[name]).read_bytes().replace(b"\r\n", b"\n")
                if data.replace(b"\r\n", b"\n") != expected:
                    raise DeploymentError(f"{name} mudou. Revise e reinstale a configuração do CD.")
                verified.add(name)
            clean = tarfile.TarInfo(name)
            clean.mode = 0o644
            clean.size = len(data)
            normalized.addfile(clean, io.BytesIO(data))
    if verified != HOST_CONFIG.keys():
        raise DeploymentError("O pacote não contém toda a configuração esperada para o Docker.")
    return hashlib.sha256(destination.read_bytes()).hexdigest()


def reconcile(github, root, state, direct_run=None):
    revision = github.main()
    if direct_run and direct_run["head_sha"] != revision:
        print("A main avançou. A execução mais recente avaliará o deploy.")
        return
    active = root / "stack" / ".naap-homolog-revision"
    if active.is_symlink() or not active.is_file():
        raise DeploymentError("Instalação existente da homologação não localizada.")
    completed = state / "deployed"
    blocked = state / "failed"
    digest = active.read_text().strip()
    if completed.is_file() and completed.read_text().strip() == f"{revision} {digest}":
        return
    if blocked.is_file() and blocked.read_text().strip() == revision:
        if direct_run:
            raise DeploymentError(f"Deploy de {revision} aguarda revisão da falha anterior.")
        print(f"Deploy de {revision} aguarda revisão da falha anterior.")
        return
    run = direct_run or approved_run(github, revision)
    if not run:
        print(f"Aguardando CI verde na main para {revision}.")
        return
    with tempfile.TemporaryDirectory(dir=state, prefix="release-") as folder:
        destination = Path(folder)
        download_release(github, run, revision, destination)
        source_path = destination / "validated.tar.gz"
        release_digest = normalize_source(destination / "source.tar.gz", source_path, state)
        if github.main() != revision:
            print("A main avançou. A próxima verificação avaliará a nova revisão.")
            return
        if digest != release_digest:
            # Reserve this attempt before starting so a systemd timeout cannot trigger repeated backups.
            blocked.write_text(revision + "\n")
            with source_path.open("rb") as source:
                result = subprocess.run(["/bin/bash", str(state / "update-admin.sh"), release_digest],
                                        stdin=source, check=False)
            if result.returncode or active.read_text().strip() != release_digest:
                raise DeploymentError(f"Deploy de {revision} falhou. Consulte o log do serviço.")
        marker = destination / "deployed"
        marker.write_text(f"{revision} {release_digest}\n")
        marker.replace(completed)
        if blocked.is_file() and blocked.read_text().strip() == revision:
            blocked.unlink()
    print(f"Homologação atualizada com {revision}, execução GitHub {run['id']}.")


def main():
    import fcntl

    os.umask(0o077)
    root = Path.home() / "naap-monitor-homolog"
    state = root / "cd"
    if root.is_symlink() or not root.is_dir() or state.is_symlink() or not state.is_dir():
        raise DeploymentError("Diretórios da homologação e do CD precisam existir.")
    if any(path.stat().st_uid != os.getuid() or path.stat().st_mode & 0o077 for path in (root, state)):
        raise DeploymentError("Diretórios da homologação e do CD devem ser privados.")
    direct = sys.argv[1:] == ["--github-actions"]
    if direct:
        token = os.environ.pop("NAAP_ACTIONS_TOKEN", "")
    elif len(sys.argv) == 1:
        secret = state / "github-token"
        mode = secret.lstat()
        if not stat.S_ISREG(mode.st_mode) or mode.st_uid != os.getuid() or mode.st_mode & 0o077:
            raise DeploymentError("O token deve ser um arquivo regular privado do operador.")
        token = secret.read_text(encoding="ascii").strip()
    else:
        raise DeploymentError("Modo de deploy desconhecido.")
    if not re.fullmatch(r"[A-Za-z0-9_.-]+", token):
        raise DeploymentError("Formato de token inválido.")
    github = GitHub(token)
    with (state / "lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        run = workflow_run(github, os.environ) if direct else None
        reconcile(github, root, state, run)


if __name__ == "__main__":
    try:
        main()
    except urllib.error.HTTPError as error:
        sys.exit(f"A API do GitHub respondeu HTTP {error.code}.")
    except DeploymentError as error:
        sys.exit(str(error))
    except (OSError, ValueError, TypeError, KeyError, zipfile.BadZipFile, tarfile.TarError):
        sys.exit("Falha ao ler o estado local ou a resposta do GitHub. Confira a configuração e tente novamente.")
