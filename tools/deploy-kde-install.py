#!/usr/bin/env python3
"""Activate a staged Plasma widget without replacing files used by a running shell."""

from contextlib import contextmanager
import fcntl
import os
from pathlib import Path
import shutil
# Query systemd with a fixed executable search path and fixed arguments.
import subprocess  # nosec B404
import sys
import tempfile

PLUGIN = 'qt-plugins/plasma/applets/io.github.dandgabr.elfvision.so'
LAUNCHER = 'libexec/elfvision/elfvision'
MARKER = '.elfvision-plasma-install'
UNIT = '''# Managed by the Elfvision Plasma installer.
[Unit]
Description=Elfvision Live quota monitor
PartOf=graphical-session.target

[Service]
Type=dbus
BusName=io.github.dandgabr.Elfvision.Config1
ExecStart=%h/.local/share/elfvision/plasma/current/libexec/elfvision/elfvision session-service
Restart=on-failure
RestartSec=5s
TimeoutStartSec=30s

[Install]
WantedBy=graphical-session.target
'''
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
    return (home / '.local/share/elfvision/plasma', config / 'plasma-workspace/env/elfvision.sh',
            config / 'systemd/user/elfvision.service')


def owned_unit(unit):
    return not unit.is_symlink() and unit.is_file() and unit.read_text() == UNIT


def other_unit_exists(unit):
    data = Path(os.environ.get('XDG_DATA_HOME') or Path.home() / '.local/share')
    paths = {data / 'systemd/user', Path('/etc/systemd/user'), Path('/usr/lib/systemd/user')}
    if analyzer := shutil.which('systemd-analyze', path='/usr/bin:/bin'):
        result = subprocess.run([analyzer, '--user', 'unit-paths'], capture_output=True, text=True, check=False)  # nosec B603
        if result.returncode == 0:
            paths.update(Path(path) for path in result.stdout.splitlines() if path.startswith('/'))
    # A transient unit launched by the GNOME ZIP ends with its session.
    return any(directory.name != 'transient' and directory != unit.parent and
               ((entry := directory / unit.name).is_symlink() or entry.exists()) for directory in paths)


def configure_startup(unit, *, remove=False):
    enabled = unit.parent / 'graphical-session.target.wants' / unit.name
    target = f'../{unit.name}'
    if remove:
        if owned_unit(unit):
            if enabled.is_symlink() and os.readlink(enabled) in (target, str(unit)):
                enabled.unlink()
            unit.unlink()
        return False
    if unit.is_symlink() or unit.exists() or other_unit_exists(unit):
        if not owned_unit(unit):
            print('Preserving an existing Elfvision systemd unit. See the installation guide to migrate it.',
                  file=sys.stderr)
        return False
    if enabled.is_symlink() or enabled.exists():
        print('Preserving an existing Elfvision systemd startup link.', file=sys.stderr)
        return False
    enabled.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode='w', dir=unit.parent) as stream:
        stream.write(UNIT)
        stream.flush()
        os.fchmod(stream.fileno(), 0o644)
        os.link(stream.name, unit)
    try:
        enabled.symlink_to(target)
    except OSError:
        unit.unlink()
        raise
    return True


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


def install(staged, root, hook, unit):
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
    new_unit = False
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
        new_unit = configure_startup(unit)
        next_link.replace(current)
    except Exception:
        if new_unit:
            configure_startup(unit, remove=True)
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
    root, hook, unit = directories()
    try:
        if sys.argv[1:] == ['uninstall']:
            if root.exists():
                with deployment_lock(root):
                    configure_startup(unit, remove=True)
                    uninstall(root, hook)
            else:
                configure_startup(unit, remove=True)
        elif sys.argv[1:] == ['owned-unit']:
            if owned_unit(unit):
                print(unit)
        elif len(sys.argv) == 3 and sys.argv[1] == 'install':
            with deployment_lock(root):
                install(Path(sys.argv[2]).absolute(), root, hook, unit)
        else:
            raise ValueError('Usage: deploy-kde-install.py install STAGED_ROOT | uninstall')
    except (OSError, ValueError) as error:
        sys.exit(str(error))


if __name__ == '__main__':
    main()
