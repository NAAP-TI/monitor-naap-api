"""Conversões com o LibreOffice instalado na imagem (modo headless, sem rede).

- Word preenchido → PDF (o PDF sai do mesmo .docx que o contador baixa, com a formatação do modelo do time);
- relatório enviado em Word (.doc, .docx, .odt, .rtf) → PDF, para a leitura do demonstrativo;
- modelo do time em .doc/.odt/.rtf → .docx.
Cada conversão usa uma pasta temporária própria (perfil do LibreOffice incluído); no máximo duas ao mesmo tempo.
"""
import os
import shutil
import subprocess
import tempfile
import threading
from pathlib import Path

LIMIT = threading.BoundedSemaphore(2)
TIMEOUT = 180
FILTERS = {"pdf": "pdf", "docx": 'docx:"MS Word 2007 XML"'}


class Unavailable(RuntimeError):
    pass


def available() -> bool:
    return bool(shutil.which("soffice") or shutil.which("libreoffice"))


def convert(files: dict[str, bytes], target: str = "pdf") -> dict[str, bytes]:
    """{nome.ext: conteúdo} → {nome.target: conteúdo}. Uma chamada do LibreOffice para todos os arquivos."""
    program = shutil.which("soffice") or shutil.which("libreoffice")
    if not program:
        raise Unavailable("A conversão de arquivos não está instalada neste servidor.")
    with LIMIT, tempfile.TemporaryDirectory(prefix="naap-conv-") as folder:
        base = Path(folder)
        sources = []
        for index, (name, content) in enumerate(files.items()):
            source = base / f"{index:03d}{Path(name).suffix.lower() or '.bin'}"
            source.write_bytes(content)
            sources.append((name, source))
        command = [program, f"-env:UserInstallation={(base / 'perfil').as_uri()}", "--headless", "--norestore",
                   "--nologo", "--nolockcheck", "--convert-to", FILTERS[target].replace('"', ""),
                   "--outdir", str(base / "saida"), *(str(source) for _name, source in sources)]
        try:
            subprocess.run(command, check=True, capture_output=True, timeout=TIMEOUT,
                           env={**os.environ, "HOME": folder})
        except (subprocess.CalledProcessError, subprocess.TimeoutExpired) as exc:
            raise Unavailable("Não foi possível converter o arquivo agora. Tente de novo.") from exc
        result = {}
        for name, source in sources:
            output = base / "saida" / f"{source.stem}.{target}"
            if not output.exists():
                raise Unavailable(f"Não foi possível converter “{name}”. Confira se o arquivo abre no Word.")
            result[f"{Path(name).stem}.{target}"] = output.read_bytes()
        return result
