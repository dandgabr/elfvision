import importlib.util
import json
from pathlib import Path
import tempfile
import unittest

spec = importlib.util.spec_from_file_location("client_import", Path(__file__).resolve().parents[1] / "tools/import-client-ids.py")
helper = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helper)

class GoogleClientTest(unittest.TestCase):
    def test_multiple_clients_use_only_the_observed_google_login(self):
        identities = {"123456789012-" + "a"*32 + ".apps.googleusercontent.com",
                      "123456789013-" + "b"*32 + ".apps.googleusercontent.com"}
        actual = sorted(identities)[1]
        self.assertEqual(helper.select_google_clients(identities, actual), [actual])
        self.assertEqual(helper.select_google_clients(identities, None), [])
        self.assertEqual(helper.select_google_clients(identities, "unknown"), [])

    def test_browser_probe_only_accepts_google_https_authorization(self):
        client = "123456789012-" + "a"*32 + ".apps.googleusercontent.com"
        path = "/o/oauth2/v2/auth?client_id=" + client
        self.assertEqual(helper.google_client_from_url("https://accounts.google.com" + path), client)
        self.assertIsNone(helper.google_client_from_url("https://accounts.google.com.evil.example" + path))
        self.assertIsNone(helper.google_client_from_url("http://accounts.google.com" + path))
        self.assertIsNone(helper.google_client_from_url("https://accounts.google.com:9999" + path))
        self.assertIsNone(helper.google_client_from_url("https://accounts.google.com" + path + "&client_id=other"))

    def test_saving_imports_merges_with_latest_private_configuration(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / "providers.local.json"
            helper.save_discoveries(path, {"codex": {"clientId": "configured-by-another-import"}})
            helper.save_discoveries(path, {"antigravity": {"clientId": "synthetic", "clientSecret": "synthetic"}})
            helper.save_discoveries(path, {"codex": {"clientId": "stale-discovery"}})
            value = json.loads(path.read_text())["providers"]
            self.assertEqual(value["codex"]["clientId"], "configured-by-another-import")
            self.assertEqual(value["antigravity"]["clientId"], "synthetic")
            self.assertEqual(path.stat().st_mode & 0o777, 0o600)

if __name__ == "__main__":
    unittest.main()
