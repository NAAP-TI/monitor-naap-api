"""Word → PDF com o LibreOffice instalado na imagem (modo headless, sem rede).

O PDF sai do mesmo .docx que o contador baixa, então a formatação do modelo do time é mantida. Cada conversão usa
uma pasta temporária própria (perfil do LibreOffice incluído) e no máximo duas rodam ao mesmo tempo.
"""
import os
import shutil
import subprocess
import tempfile
import threading
from pathlib import Path

LIMIT = threading.BoundedSemaphore(2)
TIMEOUT = 180


class Unavailable(RuntimeError):
    pass


def available() -> bool:
    return bool(shutil.which("soffice") or shutil.which("libreoffice"))


def convert(files: dict[str, bytes]) -> dict[str, bytes]:
    """{nome.docx: conteúdo} → {nome.pdf: conteúdo}. Uma chamada do LibreOffice para todos os arquivos."""
    program = shutil.which("soffice") or shutil.which("libreoffice")
    if not program:
        raise Unavailable("A conversão para PDF não está instalada neste servidor.")
    with LIMIT, tempfile.TemporaryDirectory(prefix="naap-pdf-") as folder:
        base = Path(folder)
        sources = []
        for index, (name, content) in enumerate(files.items()):
            source = base / f"{index:03d}.docx"
            source.write_bytes(content)
            sources.append((name, source))
        command = [program, f"-env:UserInstallation={(base / 'perfil').as_uri()}", "--headless", "--norestore",
                   "--nologo", "--nolockcheck", "--convert-to", "pdf", "--outdir", str(base / "pdf"),
                   *(str(source) for _name, source in sources)]
        try:
            subprocess.run(command, check=True, capture_output=True, timeout=TIMEOUT,
                           env={**os.environ, "HOME": folder})
        except (subprocess.CalledProcessError, subprocess.TimeoutExpired) as exc:
            raise Unavailable("Não foi possível gerar o PDF agora. Baixe o Word e tente de novo.") from exc
        result = {}
        for name, source in sources:
            target = base / "pdf" / f"{source.stem}.pdf"
            if not target.exists():
                raise Unavailable("Não foi possível gerar o PDF agora. Baixe o Word e tente de novo.")
            result[name.removesuffix(".docx") + ".pdf"] = target.read_bytes()
        return result
