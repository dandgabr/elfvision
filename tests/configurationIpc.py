"""Exercise both public D-Bus versions on an isolated session bus."""
import ast
import json
import select
import subprocess
import time
from contextlib import contextmanager

NAME = "io.github.dandgabr.Elfvision.Config1"
PATH = "/io/github/dandgabr/Elfvision/Config1"


def config(method, *args, quiet=False):
    output = subprocess.check_output(
        ["gdbus", "call", "--session", "--dest", NAME, "--object-path", PATH,
         "--method", f"{NAME}.{method}", *args], text=True, timeout=8,
        stderr=subprocess.DEVNULL if quiet else None,
    )
    return json.loads(ast.literal_eval(output.strip())[0])


def apply(revision, action, **request):
    return config("ApplyChanges", json.dumps(dict(request, revision=revision, action=action)))


@contextmanager
def session_service():
    with subprocess.Popen(["./elfvision", "session-service"], stdout=subprocess.DEVNULL) as host:
        try:
            deadline = time.monotonic() + 6
            while True:
                try:
                    yield_config = config("GetConfiguration", quiet=True)
                    break
                except subprocess.CalledProcessError:
                    if host.poll() is not None or time.monotonic() >= deadline:
                        raise AssertionError("session-service failed to start") from None
                    time.sleep(.03)
            yield yield_config
        finally:
            if host.poll() is None:
                host.terminate()
            assert host.wait(timeout=8) == 0


def wait_line(stream, pattern):
    deadline = time.monotonic() + 6
    while time.monotonic() < deadline:
        if select.select([stream], [], [], deadline - time.monotonic())[0]:
            line = stream.readline()
            if not line:
                break
            if pattern in line:
                return line
    raise AssertionError(f"Missing D-Bus notification: {pattern!r}")


with session_service() as empty:
    assert empty["profile"] is None and empty["mode"] is None

with subprocess.Popen(["./elfvision", "configure-service"], stdout=subprocess.DEVNULL,
                      stderr=subprocess.PIPE, text=True) as host:
    try:
        for _ in range(100):
            result = subprocess.run(
                ["gdbus", "call", "--session", "--dest", "org.freedesktop.DBus",
                 "--object-path", "/org/freedesktop/DBus", "--method",
                 "org.freedesktop.DBus.NameHasOwner", NAME], capture_output=True, text=True,
            )
            if "true" in result.stdout:
                break
            if host.poll() is not None:
                raise AssertionError(host.stderr.read())
            time.sleep(.03)
        assert config("GetCapabilities")["schemaVersion"] == 1
        initial = config("GetConfiguration")
        assert initial["profile"] is None and initial["revision"] == 0
        demo_without_profile = apply(0, "monitor", mode="demo")
        assert demo_without_profile["profile"] is None and demo_without_profile["revision"] > 0
        assert apply(0, "monitor", mode=None)["error"] == "stale_revision"
        stopped_without_profile = apply(demo_without_profile["revision"], "monitor", mode=None)
        assert stopped_without_profile["mode"] is None
        created = apply(stopped_without_profile["revision"], "create")
        assert created["profile"] and created["revision"] > 0, created
        assert "error" in apply(0, "appearance", value={"colorScheme": "dark"})
        assert len(created["demo"]["connectors"]) >= 2, created
        first, second = (row["id"] for row in created["demo"]["connectors"][:2])
        resumed_both = apply(created["revision"], "demo", value={"connected": [first, second]})
        started = apply(resumed_both["revision"], "monitor", mode="demo")
        assert started["mode"] == "demo", started

        def watch():
            return json.loads(subprocess.check_output(
                ["./elfvision", "--demo", "watch", "--once"], text=True, timeout=6))

        before = watch()
        assert before["mode"] == "demo" and len(before["connectors"]) == len(created["demo"]["connectors"]), before
        paused = apply(started["revision"], "pause", connector=first, mode="demo")
        assert paused["mode"] == "demo" and paused["demo"]["connected"] == [second], paused
        after = watch()
        rows = {row["id"]: row for row in after["connectors"]}
        assert rows[first]["state"] == "paused" and rows[second]["state"] != "paused", after
        assert after["revision"] >= before["revision"]
        changed = apply(paused["revision"], "appearance",
                        value={"colorScheme": "dark", "clockFormat": "24h"})
        assert changed["appearance"]["colorScheme"] == "dark", changed
        assert watch()["mode"] == "demo"
        stopped = apply(changed["revision"], "monitor", mode=None)
        assert stopped["mode"] is None, stopped
        assert config("GetConfiguration")["appearance"]["clockFormat"] == "24h"
        assert subprocess.run(["./elfvision", "--demo", "watch", "--once"],
                              capture_output=True, text=True, timeout=8).returncode == 1
        subprocess.run(["gjs", "-m", "tests/configurationFd.js"], check=True, timeout=12)
        state = config("GetConfiguration")
        live = apply(state["revision"], "monitor", mode="live")
        assert live["mode"] == "live" and len(live["connectors"]) == 1, live
        connector = live["connectors"][0]["id"]
        renamed = apply(live["revision"], "rename", connector=connector, label="Synthetic Live")
        assert renamed["connectors"][0]["label"] == "Synthetic Live", renamed
        assert json.loads(subprocess.check_output(
            ["./elfvision", "watch", "--once"], text=True, timeout=6))["mode"] == "live"
        switched = apply(renamed["revision"], "monitor", mode="demo")
        assert switched["mode"] == "demo" and watch()["mode"] == "demo", switched
        assert apply(switched["revision"], "monitor", mode=None)["mode"] is None
        with subprocess.Popen(["gdbus", "monitor", "--session", "--dest", NAME,
                               "--object-path", PATH], stdout=subprocess.PIPE, bufsize=0) as monitor:
            try:
                wait_line(monitor.stdout, b"is owned by")
                subprocess.run(["./elfvision", "add", "codex", "--json"], check=True,
                               stdout=subprocess.DEVNULL, timeout=6)
                wait_line(monitor.stdout, b"ConfigurationChanged")
                assert any(row["providerId"] == "codex" for row in config("GetConfiguration")["connectors"])
                current = config("GetConfiguration")
                added = apply(current["revision"], "add", provider="gemini-api", value="123456789012")
                gemini = next(row for row in added["connectors"] if row["providerId"] == "gemini-api")
                assert gemini["projectId"] == "123456789012" and gemini["geminiSetup"] == "client"
                repeated = apply(added["revision"], "add", provider="gemini-api", value=gemini["projectId"])
                assert [row["id"] for row in repeated["connectors"] if row["providerId"] == "gemini-api"] == [gemini["id"]]
            finally:
                monitor.terminate()
                monitor.wait(timeout=6)
    finally:
        host.terminate()
        host.wait(timeout=8)
with session_service() as live:
    assert live["mode"] == "live" and live["autoStartLive"] is True
    rival = subprocess.run(["./elfvision", "session-service"], capture_output=True, timeout=6)
    assert rival.returncode == 0
    changed = apply(live["revision"], "auto-start-live", value=False)
    assert changed["autoStartLive"] is False and changed["mode"] == "live"
    assert apply(changed["revision"], "auto-start-live", value="false")["error"] == "invalid_input"
    assert apply(changed["revision"], "monitor", mode=None)["mode"] is None
    time.sleep(1.2)
    assert config("GetConfiguration")["mode"] is None

with session_service() as disabled:
    assert disabled["mode"] is None and disabled["autoStartLive"] is False

print("PASS Configuration v1, monitor lifecycle and Live session startup on an isolated bus")
