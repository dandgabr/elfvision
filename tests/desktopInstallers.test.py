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
        self.install = self.home / '.local/share/elfvision/plasma'
        self.environment = dict(os.environ, HOME=str(self.home), XDG_CONFIG_HOME=str(self.config))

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
        self.invoke('uninstall')
        self.assertFalse((self.install / 'current').exists())
        self.assertFalse(hook.exists())
        self.assertEqual(profile.read_text(), 'shared profile')


if __name__ == '__main__':
    unittest.main()
