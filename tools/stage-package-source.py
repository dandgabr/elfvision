"""Stage regular package files from Git-tracked sources or a specific commit."""
import os
from pathlib import Path
import re
import shutil
# Only fixed Git commands run, without a shell.
import subprocess  # nosec B404
import sys
import tarfile


def stage_worktree(destination, paths):
    root = Path.cwd().resolve()
    listing = subprocess.check_output(['git', 'ls-files', '--cached', '-z', '--', *paths])  # nosec B603 B607
    for encoded in set(listing.split(b'\0')) - {b''}:
        name = os.fsdecode(encoded)
        source = root / name
        if source.resolve(strict=True) != source or not source.is_file():
            raise ValueError(f'Package source must be a regular file: {name}')
        target = destination / name
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(source, target)


def stage_commit(destination, commit, paths):
    if not re.fullmatch(r'(?:[0-9a-f]{40}|[0-9a-f]{64})', commit):
        raise ValueError('Package source commit must be a full Git object ID')
    # A streaming reader copies files itself, without extracting links or special files.
    command = ['git', 'archive', '--format=tar', commit, '--', *paths]
    with subprocess.Popen(command, stdout=subprocess.PIPE) as archive:  # nosec B603
        try:
            with tarfile.open(fileobj=archive.stdout, mode='r|') as source:
                for entry in source:
                    target = destination / entry.name
                    if not target.is_relative_to(destination) or '..' in Path(entry.name).parts:
                        raise ValueError(f'Invalid package path: {entry.name}')
                    if entry.isdir():
                        continue
                    if not entry.isfile():
                        raise ValueError(f'Package source must be a regular file: {entry.name}')
                    target.parent.mkdir(parents=True, exist_ok=True)
                    with source.extractfile(entry) as data, target.open('xb') as output:
                        shutil.copyfileobj(data, output)
                    target.chmod(entry.mode & 0o755)
        finally:
            archive.stdout.close()
    if archive.returncode:
        raise ValueError(f'Cannot archive package source at {commit}')


def main():
    destination, commit, *paths = sys.argv[1:]
    destination = Path(destination).resolve(strict=True)
    if commit:
        stage_commit(destination, commit, paths)
    else:
        stage_worktree(destination, paths)


if __name__ == '__main__':
    main()
