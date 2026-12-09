import json
import os
import select
import subprocess
import time

command = [os.path.join(os.getcwd(), 'elfvision'), '--demo']


def until(process, accept):
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        remaining = deadline - time.monotonic()
        if select.select([process.stdout], [], [], remaining)[0]:
            line = process.stdout.readline()
            assert line, process.poll()
            data = json.loads(line)
            if accept(data):
                return data
    raise AssertionError('Watcher did not publish the expected state')


watcher = subprocess.Popen(command + ['watch'], stdout=subprocess.PIPE, stderr=subprocess.PIPE, bufsize=0)
try:
    until(watcher, lambda value: value.get('error') == 'service_absent')
    for _ in range(2):
        service = subprocess.Popen(command + ['serve'], stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        try:
            data = until(watcher, lambda value: value.get('mode') == 'demo')
            assert data['schemaVersion'] == 1 and data['revision'] >= 0
            refresh = subprocess.run(command + ['refresh', '--json'], capture_output=True, timeout=5)
            assert refresh.returncode == 0, refresh.stderr
            assert json.loads(refresh.stdout)['result'] in ('accepted', 'grouped')
            result = subprocess.run(command + ['refresh', '--json'], capture_output=True, timeout=5)
            assert result.returncode == 5 and json.loads(result.stdout)['result'] == 'limited'
            latest = subprocess.run(command + ['watch', '--once'], capture_output=True, timeout=5, check=True)
            assert json.loads(latest.stdout)['revision'] >= data['revision']
        finally:
            if service.poll() is None:
                service.terminate()
            stdout, stderr = service.communicate(timeout=10)
        assert service.returncode == 0, (stdout, stderr)
        until(watcher, lambda value: value.get('error') == 'service_absent')
finally:
    if watcher.poll() is None:
        watcher.terminate()
    watcher.communicate(timeout=10)
print('PASS D-Bus activation policy, snapshot, refresh quota and same-client service restart')

socket = os.path.join(os.environ['XDG_RUNTIME_DIR'], 'elfvision-reconnect')
address = 'unix:path=' + socket
alt_env = {**os.environ, 'DBUS_SESSION_BUS_ADDRESS': address}


def start_bus():
    daemon = subprocess.Popen(
        ['dbus-daemon', '--nofork', '--print-address=1', '--address=' + address,
         '--config-file=tools/no-secrets-session.conf'],
        stdout=subprocess.PIPE, stderr=subprocess.PIPE, bufsize=0
    )
    assert select.select([daemon.stdout], [], [], 5)[0], 'Bus address not printed'
    assert daemon.stdout.readline().startswith(address.encode())
    return daemon


def stop(process):
    if process.poll() is None:
        process.terminate()
    return process.communicate(timeout=10)


first = start_bus()
second = None
watcher = None
service = None
try:
    watcher = subprocess.Popen(command + ['watch'], env=alt_env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, bufsize=0)
    until(watcher, lambda value: value.get('error') == 'service_absent')
    stop(first)
    until(watcher, lambda value: value.get('error') == 'ipc_disconnected')
    second = start_bus()
    until(watcher, lambda value: value.get('error') == 'service_absent')
    service = subprocess.Popen(command + ['serve'], env=alt_env, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    until(watcher, lambda value: value.get('mode') == 'demo')
finally:
    for process in (service, watcher, second, first):
        if process is not None:
            stop(process)
print('PASS same watcher reconnects after session bus replacement')

for options in (['--once'], []):
    fixture = subprocess.Popen(
        ['gjs', '-m', 'tests/ipcDelayed.js'], stdout=subprocess.PIPE, stderr=subprocess.PIPE, bufsize=0
    )
    observer = None
    try:
        assert select.select([fixture.stdout], [], [], 5)[0]
        assert fixture.stdout.readline().strip() == b'READY'
        observer = subprocess.Popen(command + ['watch'] + options,
                                    stdout=subprocess.PIPE, stderr=subprocess.PIPE, bufsize=0)
        first_current = until(observer, lambda value: value.get('mode') == 'demo')
        assert first_current['revision'] == 2, first_current
    finally:
        for process in (observer, fixture):
            if process is not None:
                stop(process)
print('PASS both watcher modes suppress a delayed, superseded snapshot')
