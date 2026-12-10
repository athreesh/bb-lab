#!/usr/bin/env python3
"""Launch a council through BB's validated RPC, without shell interpolation."""
import argparse
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile

HANDLE_RE = re.compile(r"^[a-z][a-z0-9-]{0,23}$")


def parse_seats(raw):
    """Parse the CLI's seat syntax: h=provider[=model][:edit],..."""
    seats = []
    for entry in raw.split(","):
        head, _, flag = entry.strip().partition(":")
        parts = head.split("=")
        if len(parts) not in (2, 3) or not HANDLE_RE.match(parts[0]) or not parts[1] or flag not in ("", "edit"):
            raise ValueError(f"bad seat entry '{entry.strip()}'; use h=provider[=model][:edit]")
        seat = {"handle": parts[0], "providerId": parts[1], "canEdit": flag == "edit"}
        if len(parts) == 3 and parts[2]:
            seat["model"] = parts[2]
        seats.append(seat)
    return seats


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--question-file", required=True, type=Path)
    parser.add_argument("--project", default=os.environ.get("BB_PROJECT_ID"))
    parser.add_argument("--environment", default=os.environ.get("BB_ENVIRONMENT_ID"))
    parser.add_argument("--title")
    parser.add_argument("--turns", type=int, default=8)
    parser.add_argument("--seats", help="custom roster: h=provider[=model][:edit],... (default: the preset)")
    parser.add_argument("--chief", help="chief seat handle (default: preset chief, or the first custom seat)")
    args = parser.parse_args()
    if not args.project or not args.environment:
        parser.error("provide --project and --environment, or run inside a BB thread")
    try:
        question = args.question_file.read_text(encoding="utf-8").strip()
    except OSError as error:
        parser.error(str(error))
    if not question or len(question) > 20_000:
        parser.error("the question must contain 1–20,000 characters")
    if not 2 <= args.turns <= 40:
        parser.error("--turns must be between 2 and 40")
    payload = {
        "projectId": args.project,
        "environmentId": args.environment,
        "question": question,
        "turns": args.turns,
    }
    if args.title is not None:
        payload["title"] = args.title
    if args.seats is not None:
        try:
            payload["seats"] = parse_seats(args.seats)
        except ValueError as error:
            parser.error(str(error))
        if not 2 <= len(payload["seats"]) <= 8:
            parser.error("--seats needs 2–8 seats")
    if args.chief is not None:
        payload["chief"] = args.chief
    with tempfile.TemporaryDirectory(prefix="bb-council-launch-") as directory:
        input_file = Path(directory) / "input.json"
        input_file.write_text(json.dumps(payload), encoding="utf-8")
        result = subprocess.run([
            "bb", "plugin", "rpc", "call", "council", "councils_launch",
            "--input-file", str(input_file), "--json",
        ], check=False)
    return result.returncode


if __name__ == "__main__":
    raise SystemExit(main())
