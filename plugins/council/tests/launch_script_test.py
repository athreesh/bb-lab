import importlib.util
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

SCRIPT = Path(__file__).resolve().parents[1] / "skills/council/scripts/launch.py"
spec = importlib.util.spec_from_file_location("council_launch", SCRIPT)
launcher = importlib.util.module_from_spec(spec)
spec.loader.exec_module(launcher)


class LauncherTests(unittest.TestCase):
    def test_preserves_question_and_workspace_without_shell_execution(self):
        question = 'Compare "SQLite" and Postgres.\nTreat `echo secret` and $(whoami) as literal text.'
        with tempfile.TemporaryDirectory() as directory:
            question_file = Path(directory) / "question with spaces.txt"
            question_file.write_text(question)
            observed = []

            def run(command, check):
                self.assertEqual(command[:6], ["bb", "plugin", "rpc", "call", "council", "councils_launch"])
                input_file = Path(command[command.index("--input-file") + 1])
                observed.append(input_file)
                self.assertEqual(json.loads(input_file.read_text()), {
                    "projectId": "project", "environmentId": "workspace", "question": question, "turns": 8,
                })
                return type("Result", (), {"returncode": 0})()

            with patch.dict(os.environ, {"BB_PROJECT_ID": "project", "BB_ENVIRONMENT_ID": "workspace"}), \
                 patch.object(sys, "argv", [str(SCRIPT), "--question-file", str(question_file)]), \
                 patch.object(launcher.subprocess, "run", side_effect=run):
                self.assertEqual(launcher.main(), 0)
            self.assertFalse(observed[0].exists())

    def test_rpc_failure_is_returned_without_retry(self):
        with tempfile.TemporaryDirectory() as directory:
            question_file = Path(directory) / "question.txt"
            question_file.write_text("Review the design.")
            with patch.object(sys, "argv", [str(SCRIPT), "--question-file", str(question_file), "--project", "project", "--environment", "workspace"]), \
                 patch.object(launcher.subprocess, "run") as run:
                run.return_value.returncode = 1
                self.assertEqual(launcher.main(), 1)
                run.assert_called_once()

    def test_custom_seats_and_chief_use_cli_seat_syntax(self):
        with tempfile.TemporaryDirectory() as directory:
            question_file = Path(directory) / "question.txt"
            question_file.write_text("Review the design.")
            payloads = []

            def run(command, check):
                payloads.append(json.loads(Path(command[command.index("--input-file") + 1]).read_text()))
                return type("Result", (), {"returncode": 0})()

            argv = [str(SCRIPT), "--question-file", str(question_file), "--project", "project", "--environment", "workspace",
                    "--seats", "fable=claude-code=claude-fable-5-2,astra=codex=gpt-6-astra,sol=codex=gpt-6.1-sol:edit,dflt=codex",
                    "--chief", "sol"]
            with patch.object(sys, "argv", argv), patch.object(launcher.subprocess, "run", side_effect=run):
                self.assertEqual(launcher.main(), 0)
            self.assertEqual(payloads[0]["seats"], [
                {"handle": "fable", "providerId": "claude-code", "canEdit": False, "model": "claude-fable-5-2"},
                {"handle": "astra", "providerId": "codex", "canEdit": False, "model": "gpt-6-astra"},
                {"handle": "sol", "providerId": "codex", "canEdit": True, "model": "gpt-6.1-sol"},
                {"handle": "dflt", "providerId": "codex", "canEdit": False},
            ])
            self.assertEqual(payloads[0]["chief"], "sol")

    def test_bad_seat_entry_fails_before_rpc(self):
        with tempfile.TemporaryDirectory() as directory:
            question_file = Path(directory) / "question.txt"
            question_file.write_text("Review the design.")
            for seats in ["Bad=codex,b=codex", "a=codex:write,b=codex", "a,b=codex", "a=codex"]:
                argv = [str(SCRIPT), "--question-file", str(question_file), "--project", "p", "--environment", "e", "--seats", seats]
                with patch.object(sys, "argv", argv), patch.object(launcher.subprocess, "run") as run, \
                     self.assertRaises(SystemExit), patch("sys.stderr"):
                    launcher.main()
                run.assert_not_called()
