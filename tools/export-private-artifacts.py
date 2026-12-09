#!/usr/bin/env python3
"""Copy regular artifacts from a private session using anchored directory descriptors."""

import argparse
from contextlib import contextmanager
import os
import secrets
import shutil
import stat

DIRECTORY_FLAGS = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
FILE_FLAGS = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK
CREATE_FLAGS = os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW


def directory_fd(name, parent=None, *, create=False):
    if create:
        try:
            os.mkdir(name, 0o700, dir_fd=parent)
        except FileExistsError:
            pass
    return os.open(name, DIRECTORY_FLAGS, dir_fd=parent)


@contextmanager
def open_directory(name, parent=None, *, create=False):
    fd = directory_fd(name, parent, create=create)
    try:
        yield fd
    finally:
        os.close(fd)


@contextmanager
def open_directory_path(path, *, create=False):
    """Resolve every component of a host path without following symbolic links."""
    parts = os.path.abspath(path).split(os.sep)
    fd = directory_fd(os.sep)
    try:
        for part in parts[1:]:
            if not part:
                continue
            next_fd = directory_fd(part, fd, create=create)
            os.close(fd)
            fd = next_fd
        yield fd
    finally:
        os.close(fd)


@contextmanager
def open_file(name, parent):
    fd = os.open(name, FILE_FLAGS, dir_fd=parent)
    try:
        if not stat.S_ISREG(os.fstat(fd).st_mode):
            raise ValueError(f'not a regular artifact: {name!r}')
        with os.fdopen(fd, 'rb', closefd=False) as source:
            yield source
    finally:
        os.close(fd)


@contextmanager
def write_atomic(parent, name):
    temporary = '.gaq-' + secrets.token_hex(16)
    fd = os.open(temporary, CREATE_FLAGS, 0o600, dir_fd=parent)
    try:
        with os.fdopen(fd, 'wb') as target:
            yield target
        os.replace(temporary, name, src_dir_fd=parent, dst_dir_fd=parent)
    finally:
        try:
            os.unlink(temporary, dir_fd=parent)
        except FileNotFoundError:
            pass


def copy_file(source, source_fd, target, target_fd):
    with open_file(source, source_fd) as stream, write_atomic(target_fd, target) as out:
        shutil.copyfileobj(stream, out)


def copy_tree(source_fd, target_fd, *, skip_status=False):
    for name in os.listdir(source_fd):
        if skip_status and name == 'run-status.txt':
            continue
        info = os.stat(name, dir_fd=source_fd, follow_symlinks=False)
        if stat.S_ISDIR(info.st_mode):
            with open_directory(name, source_fd) as child:
                with open_directory(name, target_fd, create=True) as target:
                    copy_tree(child, target)
        elif stat.S_ISREG(info.st_mode):
            copy_file(name, source_fd, name, target_fd)
        else:
            raise ValueError(f'not a regular artifact or directory: {name!r}')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('work')
    parser.add_argument('log')
    parser.add_argument('destination')
    parser.add_argument('--status', type=int)
    args = parser.parse_args()

    with open_directory_path(args.work) as work:
        if args.destination:
            # Validate the capture root before creating anything at the destination.
            with open_directory('captures', work) as captures:
                with open_directory_path(args.destination, create=True) as output:
                    copy_tree(captures, output, skip_status=args.status is not None)
                    if args.status is not None:
                        with write_atomic(output, 'run-status.txt') as marker:
                            marker.write(f'exit_status={args.status}\n'.encode('ascii'))
        if args.log:
            try:
                os.stat('shell.log', dir_fd=work, follow_symlinks=False)
            except FileNotFoundError:
                return
            with open_directory_path(os.path.dirname(os.path.abspath(args.log))) as parent:
                copy_file('shell.log', work, os.path.basename(args.log), parent)


if __name__ == '__main__':
    main()
