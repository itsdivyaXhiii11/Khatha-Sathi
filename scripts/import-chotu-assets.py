#!/usr/bin/env python3
"""Import private Chotu runtime assets from the supplied ZIP into ignored storage.

Nothing is copied into the tracked repository. The destination defaults to
`<repo>/.local/chotu`, which is git-ignored.
"""

from __future__ import annotations

import argparse
import os
import shutil
import zipfile
from pathlib import Path

SOURCE_PREFIX = "chotu.ai{Old}/Chotu_AI_final/"
ALLOWED_FILES = {
    ".env",
    "mock_customers.json",
    "chotu_chetana_test.wav",
    "chotu_demo_reply.wav",
}
ALLOWED_PREFIXES = (
    "pretrained_models/",
    "voice_auth/voice_profiles/",
    "voice_auth/recordings/",
    "voice_auth/test_samples/",
)


def should_copy(relative: str) -> bool:
    if relative in ALLOWED_FILES:
        return True
    return any(relative.startswith(prefix) for prefix in ALLOWED_PREFIXES)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("archive", type=Path, help="Path to the Chotu ZIP archive")
    parser.add_argument(
        "--dest",
        type=Path,
        default=Path(__file__).resolve().parents[1] / ".local" / "chotu",
        help="Private destination directory (default: <repo>/.local/chotu)",
    )
    parser.add_argument(
        "--no-secrets",
        action="store_true",
        help="Do not copy the ZIP's .env. Copy .env.example manually and fill it in.",
    )
    parser.add_argument(
        "--force",
        action="store_true",
        help="Overwrite an existing voice profile and other imported assets.",
    )
    args = parser.parse_args()

    archive = args.archive.expanduser().resolve()
    destination = args.dest.expanduser().resolve()
    if not archive.is_file():
        raise SystemExit(f"Archive not found: {archive}")
    destination.mkdir(parents=True, exist_ok=True)

    copied = 0
    skipped_existing = 0
    with zipfile.ZipFile(archive) as bundle:
        for info in bundle.infolist():
            if info.is_dir() or not info.filename.startswith(SOURCE_PREFIX):
                continue
            relative = info.filename[len(SOURCE_PREFIX):]
            if not should_copy(relative):
                continue
            if relative == ".env" and args.no_secrets:
                continue
            target = destination / relative
            if target.exists() and not args.force:
                skipped_existing += 1
                continue
            target.parent.mkdir(parents=True, exist_ok=True)
            with bundle.open(info) as source, target.open("wb") as output:
                shutil.copyfileobj(source, output)
            if relative == ".env":
                os.chmod(target, 0o600)
            copied += 1

    env_file = destination / ".env"
    example = Path(__file__).resolve().parents[1] / "services" / "chotu" / ".env.example"
    if not env_file.exists():
        shutil.copyfile(example, env_file)
        os.chmod(env_file, 0o600)
        print(f"Created {env_file} from the safe template. Add your private API keys.")

    print(f"Imported {copied} private asset(s) into {destination}")
    if skipped_existing:
        print(f"Kept {skipped_existing} existing asset(s); use --force to overwrite.")
    print("The .env, voice profile, recordings, and models stay untracked by Git.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
