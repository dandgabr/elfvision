#!/usr/bin/env python3
"""Activate a staged Plasma widget without replacing files used by a running shell."""

from contextlib import contextmanager
import fcntl
import os
from pathlib import Path
import shutil
import sys
import tempfile

PLUGIN = 'qt-plugins/plasma/applets/io.github.dandgabr.elfvision.so'
LAUNCHER = 'libexec/elfvision/elfvision'
MARKER = '.elfvision-plasma-install'
HOOK = '''#!/bin/sh
# Managed by the Elfvision Plasma installer.
elfvision_plasma_root="$HOME/.local/share/elfvision/plasma/current"
if [ -f "$elfvision_plasma_root/qt-plugins/plasma/applets/io.github.dandgabr.elfvision.so" ]; then
    export QT_PLUGIN_PATH="$elfvision_plasma_root/qt-plugins${QT_PLUGIN_PATH:+:$QT_PLUGIN_PATH}"
    export XDG_DATA_DIRS="$elfvision_plasma_root/share:${XDG_DATA_DIRS:-/usr/local/share:/usr/share}"
fi
unset elfvision_plasma_root
'''


def directories():
    home = Path.home()
    config = Path(os.environ.get('XDG_CONFIG_HOME') or home / '.config')
    if not home.is_absolute() or not config.is_absolute():
        raise ValueError('HOME and XDG_CONFIG_HOME must be absolute paths')
    return home / '.local/share/elfvision/plasma', config / 'plasma-workspace/env/elfvision.sh'


@contextmanager
def deployment_lock(root):
    if root.is_symlink():
        raise ValueError('Refusing a symbolic link as the Plasma install root')
    root.mkdir(parents=True, exist_ok=True, mode=0o700)
    fd = os.open(root / '.install.lock', os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
    with os.fdopen(fd, 'rb') as lease:
        fcntl.flock(lease, fcntl.LOCK_EX)
        yield


def managed(root, name):
    return (name.startswith('build-') and Path(name).name == name
            and not (root / name).is_symlink() and (root / name / MARKER).is_file())


def active_build(root):
    current = root / 'current'
    if current.is_symlink():
        name = os.readlink(current)
        if managed(root, name):
            return name
        raise ValueError('The current link points outside managed Elfvision builds')
    if current.exists():
        raise ValueError('Refusing to replace an unmanaged current path')
    return None


def install(staged, root, hook):
    for relative in (PLUGIN, LAUNCHER):
        entry = staged / relative
        if entry.resolve() != entry or not entry.is_file():
            raise ValueError(f'Missing or invalid staged file: {relative}')
    if hook.is_symlink() or (hook.exists() and hook.read_text() != HOOK):
        raise ValueError('Refusing to overwrite an existing Plasma startup hook')

    previous = active_build(root)
    build = Path(tempfile.mkdtemp(prefix='build-', dir=root))
    current = root / 'current'
    next_link = root / f'.{build.name}.next'
    hook_temp = None
    new_hook = False
    try:
        shutil.copytree(staged, build, dirs_exist_ok=True, symlinks=True)
        (build / MARKER).touch()
        hook.parent.mkdir(parents=True, exist_ok=True)
        if not hook.exists():
            with tempfile.NamedTemporaryFile(mode='w', dir=hook.parent, delete=False) as stream:
                hook_temp = Path(stream.name)
                stream.write(HOOK)
            os.link(hook_temp, hook)
            new_hook = True
        next_link.symlink_to(build.name, target_is_directory=True)
        next_link.replace(current)
    except Exception:
        if new_hook:
            hook.unlink(missing_ok=True)
        shutil.rmtree(build)
        raise
    finally:
        next_link.unlink(missing_ok=True)
        if hook_temp:
            hook_temp.unlink(missing_ok=True)

    # The preceding build remains available while the user finishes their
    # session. A later update can discard older installer-owned payloads.
    for old in root.iterdir():
        if old.name not in (build.name, previous) and managed(root, old.name):
            try:
                shutil.rmtree(old)
            except OSError as error:
                print(f'Could not remove a previous Elfvision build: {error}', file=sys.stderr)


def uninstall(root, hook):
    if active_build(root):
        (root / 'current').unlink()
    if not hook.is_symlink() and hook.is_file() and hook.read_text() == HOOK:
        hook.unlink()
    for path in root.iterdir():
        if managed(root, path.name):
            shutil.rmtree(path)


def main():
    root, hook = directories()
    try:
        if sys.argv[1:] == ['uninstall']:
            if root.exists():
                with deployment_lock(root):
                    uninstall(root, hook)
        elif len(sys.argv) == 3 and sys.argv[1] == 'install':
            with deployment_lock(root):
                install(Path(sys.argv[2]).absolute(), root, hook)
        else:
            raise ValueError('Usage: deploy-kde-install.py install STAGED_ROOT | uninstall')
    except (OSError, ValueError) as error:
        sys.exit(str(error))


if __name__ == '__main__':
    main()
