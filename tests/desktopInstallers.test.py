"""Verify Plasma activation, replacement, and preservation of other data."""
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

HELPER = Path(__file__).resolve().parents[1] / 'tools/deploy-kde-install.py'
PLUGIN = 'qt-plugins/plasma/applets/io.github.dandgabr.elfvision.so'


class PlasmaDeploymentTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.home = Path(temporary.name)
        self.config = self.home / 'config'
        self.data = self.home / 'data'
        self.install = self.home / '.local/share/elfvision/plasma'
        self.unit = self.config / 'systemd/user/elfvision.service'
        self.enabled = self.unit.parent / 'graphical-session.target.wants/elfvision.service'
        self.environment = dict(os.environ, HOME=str(self.home), XDG_CONFIG_HOME=str(self.config),
                                XDG_DATA_HOME=str(self.data))

    def package(self, name, files):
        prefix = self.home / name
        prefix.mkdir()
        for path, content in files.items():
            target = prefix / path
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(content)
            target.chmod(0o755)
        return prefix

    def invoke(self, *args, check=True):
        return subprocess.run([sys.executable, '-I', HELPER, *map(str, args)], env=self.environment,
                              capture_output=True, text=True, check=check)

    def test_incomplete_update_keeps_existing_installation(self):
        files = {PLUGIN: 'old plugin', 'libexec/elfvision/elfvision': 'launch'}
        self.invoke('install', self.package('working', files))
        current = self.install / 'current'
        initial = current.resolve()
        failed = self.invoke('install', self.package('incomplete', {PLUGIN: 'new plugin'}), check=False)
        self.assertNotEqual(failed.returncode, 0)
        self.assertEqual(current.resolve(), initial)
        self.assertEqual((current / PLUGIN).read_text(), 'old plugin')

    def test_update_and_uninstall_preserve_shared_profile(self):
        profile = self.config / 'elfvision/profile.json'
        profile.parent.mkdir(parents=True)
        profile.write_text('shared profile')
        self.invoke('install', self.package('first', {PLUGIN: 'first', 'libexec/elfvision/elfvision': 'launch'}))
        self.invoke('install', self.package('second', {PLUGIN: 'second', 'libexec/elfvision/elfvision': 'launch'}))
        self.assertEqual((self.install / 'current' / PLUGIN).read_text(), 'second')
        hook = self.config / 'plasma-workspace/env/elfvision.sh'
        self.assertTrue(hook.is_file())
        self.assertIn('ExecStart=%h/.local/share/elfvision/plasma/current/libexec/elfvision/elfvision session-service',
                      self.unit.read_text())
        self.assertEqual(self.enabled.resolve(), self.unit)
        self.invoke('uninstall')
        self.assertFalse((self.install / 'current').exists())
        self.assertFalse(hook.exists())
        self.assertFalse(self.unit.exists())
        self.assertFalse(self.enabled.is_symlink())
        self.assertEqual(profile.read_text(), 'shared profile')

    def test_preserves_custom_startup_unit(self):
        self.unit.parent.mkdir(parents=True)
        self.unit.write_text('custom unit')
        installed = self.invoke('install', self.package('build', {PLUGIN: 'plugin', 'libexec/elfvision/elfvision': 'launch'}))
        self.assertIn('existing Elfvision systemd unit', installed.stderr)
        self.assertFalse(self.enabled.is_symlink())
        self.invoke('uninstall')
        self.assertEqual(self.unit.read_text(), 'custom unit')

    def test_does_not_shadow_custom_unit_under_xdg_data_home(self):
        custom = self.data / 'systemd/user/elfvision.service'
        custom.parent.mkdir(parents=True)
        custom.write_text('custom unit')
        self.invoke('install', self.package('build', {PLUGIN: 'plugin', 'libexec/elfvision/elfvision': 'launch'}))
        self.assertFalse(self.unit.exists())
        self.assertEqual(custom.read_text(), 'custom unit')


if __name__ == '__main__':
    unittest.main()
