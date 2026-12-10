import hashlib
import io
import tarfile
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import Mock, patch

import reconcile

REVISION = "a" * 40
OTHER_REVISION = "b" * 40
RUN = {"id": 123, "run_attempt": 2, "head_sha": REVISION, "event": "push",
       "head_branch": "main", "head_repository": {"full_name": reconcile.REPO},
       "status": "completed", "conclusion": "success"}
DIRECT_ENV = {"GITHUB_REPOSITORY": reconcile.REPO, "GITHUB_EVENT_NAME": "push", "GITHUB_REF": "refs/heads/main",
              "GITHUB_SHA": REVISION, "GITHUB_RUN_ID": "123", "GITHUB_RUN_ATTEMPT": "2"}


class DeploymentTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.state = self.root / "cd"
        self.state.mkdir()
        stack = self.root / "stack"
        stack.mkdir()
        self.marker = stack / ".naap-homolog-revision"
        self.marker.write_text("0" * 64 + "\n")
        self.github = Mock()
        self.github.main.return_value = REVISION

    def test_ignores_fork_pull_request_and_other_sha(self):
        for remote in ({"head_repository": {"full_name": "another/monitor-naap-api"}},
                       {"event": "pull_request"}, {"head_sha": OTHER_REVISION}, {"head_branch": "topic"}):
            with self.subTest(remote=remote):
                self.github.json.return_value = {"workflow_runs": [RUN | remote]}
                self.assertIsNone(reconcile.approved_run(self.github, REVISION))

    def test_latest_run_must_pass(self):
        self.github.json.return_value = {"workflow_runs": [RUN, RUN | {"id": 124, "conclusion": "failure"}]}
        self.assertIsNone(reconcile.approved_run(self.github, REVISION))
        self.github.json.return_value = {"workflow_runs": [RUN]}
        self.assertEqual(reconcile.approved_run(self.github, REVISION), RUN)

    def test_direct_deploy_accepts_only_the_current_attempt_of_the_homolog_workflow(self):
        live_run = RUN | {"path": ".github/workflows/homolog.yml@main", "status": "in_progress", "conclusion": None}
        self.github.json.return_value = live_run
        self.assertEqual(reconcile.workflow_run(self.github, DIRECT_ENV), live_run)
        for env in ({"GITHUB_EVENT_NAME": "pull_request"}, {"GITHUB_REF": "refs/heads/topic"},
                    {"GITHUB_RUN_ATTEMPT": "1"}, {"GITHUB_SHA": OTHER_REVISION},
                    {"GITHUB_REPOSITORY": "other/monitor-naap-api"}):
            with self.subTest(env=env), self.assertRaises(reconcile.DeploymentError):
                reconcile.workflow_run(self.github, DIRECT_ENV | env)
        self.github.json.return_value = live_run | {"path": ".github/workflows/other.yml"}
        with self.assertRaises(reconcile.DeploymentError):
            reconcile.workflow_run(self.github, DIRECT_ENV)

    @patch("reconcile.approved_run")
    @patch("reconcile.normalize_source", return_value="0" * 64)
    @patch("reconcile.download_release")
    def test_direct_deploy_reuses_current_artifact_without_waiting_for_its_own_run(self, download, normalize, approve):
        reconcile.reconcile(self.github, self.root, self.state, RUN)
        download.assert_called_once()
        self.assertEqual(download.call_args.args[:3], (self.github, RUN, REVISION))
        approve.assert_not_called()
        self.assertTrue((self.state / "deployed").is_file())

    @patch("reconcile.download_release")
    def test_direct_deploy_skips_superseded_or_previously_failed_revisions(self, download):
        self.github.main.return_value = OTHER_REVISION
        reconcile.reconcile(self.github, self.root, self.state, RUN)
        self.github.main.return_value = REVISION
        (self.state / "failed").write_text(REVISION + "\n")
        with self.assertRaises(reconcile.DeploymentError):
            reconcile.reconcile(self.github, self.root, self.state, RUN)
        download.assert_not_called()

    def artifact(self, contents, *, correct_digest=True):
        archive = io.BytesIO()
        with zipfile.ZipFile(archive, "w") as bundle:
            for name, data in contents.items():
                bundle.writestr(name, data)
        self.github.get.return_value = archive.getvalue()
        digest = hashlib.sha256(archive.getvalue()).hexdigest() if correct_digest else "0" * 64
        self.github.json.return_value = {"artifacts": [{"id": 321, "name": f"homolog-{REVISION}-2",
                                                         "expired": False, "digest": "sha256:" + digest}]}

    def test_checks_digest_revision_and_allowed_files(self):
        files = {"revision": REVISION + "\n", "source.tar.gz": b"test-source"}
        for contents, correct_digest in ((files, False), (files | {"revision": OTHER_REVISION + "\n"}, True),
                                         (files | {"../unexpected": "test"}, True)):
            with self.subTest(correct_digest=correct_digest, names=contents.keys()):
                self.artifact(contents, correct_digest=correct_digest)
                with self.assertRaises(reconcile.DeploymentError):
                    reconcile.download_release(self.github, RUN, REVISION, self.state)
                self.assertFalse((self.state / "source.tar.gz").exists())
        self.artifact(files)
        reconcile.download_release(self.github, RUN, REVISION, self.state)
        self.assertEqual((self.state / "source.tar.gz").read_bytes(), b"test-source")
        self.github.get.assert_called_with("/actions/artifacts/321/zip", limit=reconcile.LIMIT)

    def test_source_rejects_links_and_changed_docker_configuration(self):
        source = self.state / "input.tar.gz"
        destination = self.state / "validated.tar.gz"
        for name in reconcile.HOST_CONFIG.values():
            (self.state / name).write_bytes(b"trusted\n")

        panel_paths = ("frontend/package.json", "frontend/package-lock.json", "frontend/index.html",
                       "frontend/vite.config.js", "frontend/public/favicon.svg", "frontend/src/main.jsx",
                       "frontend/src/pages/admin/People.jsx", "frontend/src/styles/app.css")

        def prepare(changed=False, with_link=False, unexpected_panel_file=False):
            with tarfile.open(source, "w:gz") as archive:
                paths = (*reconcile.HOST_CONFIG, *panel_paths)
                if unexpected_panel_file:
                    paths += ("frontend/src/other.json",)
                for name in paths:
                    data = b"changed\n" if changed and name.endswith(".yaml") else b"trusted\n"
                    entry = tarfile.TarInfo(name)
                    entry.size = len(data)
                    archive.addfile(entry, io.BytesIO(data))
                if with_link:
                    entry = tarfile.TarInfo("backend/mvp/entry.py")
                    entry.type = tarfile.SYMTYPE
                    entry.linkname = "../../../outside"
                    archive.addfile(entry)

        for options in ({"changed": True}, {"with_link": True}, {"unexpected_panel_file": True}):
            prepare(**options)
            with self.assertRaises(reconcile.DeploymentError):
                reconcile.normalize_source(source, destination, self.state)
        prepare()
        first = reconcile.normalize_source(source, destination, self.state)
        self.assertEqual(reconcile.normalize_source(source, destination, self.state), first)
        with tarfile.open(destination) as archive:
            self.assertTrue(set(panel_paths).issubset(archive.getnames()))

    @patch("reconcile.subprocess.run")
    @patch("reconcile.normalize_source", return_value="1" * 64)
    @patch("reconcile.download_release")
    @patch("reconcile.approved_run", return_value=RUN)
    def test_new_push_aborts_before_deploy(self, approval, download, normalize, execute):
        self.github.main.side_effect = [REVISION, OTHER_REVISION]
        reconcile.reconcile(self.github, self.root, self.state)
        execute.assert_not_called()

    @patch("reconcile.approved_run")
    def test_already_deployed_does_not_download_or_deploy(self, approve):
        (self.state / "deployed").write_text(f"{REVISION} {self.marker.read_text().strip()}\n")
        reconcile.reconcile(self.github, self.root, self.state)
        approve.assert_not_called()

    @patch("reconcile.approved_run", return_value=RUN)
    def test_records_success_after_the_updater_switches_release(self, approval):
        digest = "2" * 64

        def normalize(source, destination, state):
            destination.write_bytes(b"test-source")
            return digest

        def install(command, *, stdin, check):
            self.assertEqual(command, ["/bin/bash", str(self.state / "update-admin.sh"), digest])
            self.assertEqual((self.state / "failed").read_text().strip(), REVISION)
            self.assertEqual(stdin.read(), b"test-source")
            self.marker.write_text(digest + "\n")
            return Mock(returncode=0)

        with patch("reconcile.download_release"), patch("reconcile.normalize_source", side_effect=normalize), \
                patch("reconcile.subprocess.run", side_effect=install):
            reconcile.reconcile(self.github, self.root, self.state)
        self.assertEqual((self.state / "deployed").read_text().strip(), f"{REVISION} {digest}")
        self.assertFalse((self.state / "failed").exists())

    @patch("reconcile.subprocess.run", return_value=Mock(returncode=1))
    @patch("reconcile.approved_run", return_value=RUN)
    def test_failed_deploy_is_not_retried_unattended(self, approval, execute):
        def normalize(source, destination, state):
            destination.write_bytes(b"test-source")
            return "2" * 64

        with patch("reconcile.download_release"), patch("reconcile.normalize_source", side_effect=normalize):
            with self.assertRaises(reconcile.DeploymentError):
                reconcile.reconcile(self.github, self.root, self.state)
            reconcile.reconcile(self.github, self.root, self.state)
        execute.assert_called_once()
        self.assertFalse((self.state / "deployed").exists())


if __name__ == "__main__":
    unittest.main()
