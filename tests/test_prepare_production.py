import io
import os
import runpy
import stat
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch


ROOT = Path(__file__).resolve().parents[1]
PREPARE = ROOT / "infrastructure/mvp/prepare-production.py"


class PilotOrigin(unittest.TestCase):
    def test_validates_and_normalizes_https_origin(self):
        origin = runpy.run_path(str(PREPARE))["pilot_origin"]
        self.assertEqual(origin("https://Monitor.Example.Invalid:443"), "https://monitor.example.invalid")
        for value in ("http://monitor.example.invalid", "https://monitor.example.invalid/", "https://bad..invalid",
                      "https://monitor.example.invalid:65536", "https://monitor.example.invalid:0",
                      "https://user@monitor.example.invalid", "https://monitor.example.invalid;cmd"):
            with self.subTest(value=value), self.assertRaises(ValueError):
                origin(value)


@unittest.skipUnless(os.name == "posix", "Verifica permissões dos arquivos no Linux")
class PrepareProduction(unittest.TestCase):
    def setUp(self):
        self.prepare = runpy.run_path(str(PREPARE))["prepare"]
        workspace = self.enterContext(tempfile.TemporaryDirectory())
        self.home = Path(workspace)
        self.stack = "naap-test-secrets"
        self.setup = self.home / ".local/share/naap-monitor" / self.stack
        self.secrets = self.setup / "secrets"
        self.admin = self.setup / "first_admin_password"
        self.env_file = self.setup / ".env.production"
        self.output = self.enterContext(redirect_stdout(io.StringIO()))
        self.enterContext(patch.object(Path, "home", return_value=self.home))
        self.enterContext(patch.dict(os.environ, {"DOCKER_HOST": "unix:///var/run/docker.sock"}, clear=True))
        self.addCleanup(os.umask, os.umask(0o077))
        self.volume_names = ""

        def command(*argv):
            if argv[0] == "git":
                return "be947874fac3"
            if argv == ("docker", "volume", "ls", "-q"):
                return self.volume_names
            return ""

        self.enterContext(patch.dict(self.prepare.__globals__, command=command))

    def test_creates_distinct_private_secrets_without_exposing_values(self):
        self.prepare(self.stack, 8123, True)
        self.assertEqual(stat.S_IMODE(self.setup.stat().st_mode), 0o700)
        self.assertEqual(stat.S_IMODE(self.secrets.stat().st_mode), 0o700)
        self.assertEqual(stat.S_IMODE(self.env_file.stat().st_mode), 0o600)
        self.assertEqual(stat.S_IMODE(self.admin.stat().st_mode), 0o600)
        services = list(self.secrets.iterdir())
        self.assertEqual({service.name for service in services}, {"postgres_password", "mvp_db_password", "auth_db_password"})
        self.assertTrue(all(stat.S_IMODE(service.stat().st_mode) == 0o444 for service in services))
        passwords = {path.read_text().strip() for path in [self.admin, *services]}
        self.assertEqual(len(passwords), 4)
        config = self.env_file.read_text()
        self.assertIn("NAAP_HTTP_PORT=8123\n", config)
        self.assertIn(f"NAAP_SECRET_DIR={self.secrets}\n", config)
        self.assertTrue(all(len(password) == 64 and password not in config and password not in self.output.getvalue()
                            for password in passwords))

    def test_preserves_files_and_refuses_to_overwrite_configuration(self):
        self.prepare(self.stack, 8123, False)
        self.assertFalse(self.admin.exists())
        path = self.secrets / "postgres_password"
        password = path.read_bytes()
        self.prepare(self.stack, 8123, False)
        self.assertTrue(path.read_bytes() == password)
        with self.assertRaisesRegex(ValueError, "outros parâmetros"):
            self.prepare(self.stack, 8124, False)
        self.assertIn("NAAP_HTTP_PORT=8123\n", self.env_file.read_text())

    def test_refuses_volume_and_remote_engine(self):
        self.volume_names = f"{self.stack}_postgres_data"
        with self.assertRaisesRegex(ValueError, "contêiner ou volume"):
            self.prepare(self.stack, 8123, True)
        with patch.dict(os.environ, {"DOCKER_HOST": "ssh://example.invalid"}):
            with self.assertRaisesRegex(ValueError, "Docker Engine local"):
                self.prepare(self.stack, 8123, True)
        self.assertFalse(self.setup.exists())

    def test_writes_the_https_origin_into_the_pilot_configuration(self):
        self.prepare(self.stack, 8123, False, "https://Monitor.Example.Invalid:443")
        self.assertIn("NAAP_PUBLIC_ORIGIN=https://monitor.example.invalid\n", self.env_file.read_text())

    def test_refuses_symbolic_link_in_secret_directory(self):
        self.prepare(self.stack, 8123, False)
        target = self.home / "unrelated-file"
        target.write_text("original")
        secret = self.secrets / "postgres_password"
        secret.unlink()
        secret.symlink_to(target)
        with self.assertRaisesRegex(ValueError, "Arquivo existente incompatível"):
            self.prepare(self.stack, 8123, True)
        self.assertEqual(target.read_text(), "original")
        self.assertFalse(self.admin.exists())

    def test_refuses_untrusted_parent_directory(self):
        target = self.home / "outside"
        target.mkdir()
        local = self.home / ".local"
        local.symlink_to(target, target_is_directory=True)
        with self.assertRaisesRegex(ValueError, "bloquear gravação"):
            self.prepare(self.stack, 8123, True)
        self.assertFalse((target / "share").exists())
        local.unlink()
        local.mkdir()
        local.chmod(0o770)
        with self.assertRaisesRegex(ValueError, "bloquear gravação"):
            self.prepare(self.stack, 8123, True)
        self.assertFalse(self.env_file.exists())


if __name__ == "__main__":
    unittest.main()
