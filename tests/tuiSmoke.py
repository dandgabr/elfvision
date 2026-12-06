import fcntl
import os
import pty
import select
import signal
import struct
import subprocess
import sys
import termios
import time

repo = sys.argv[1]
command = [os.path.join(repo, 'elfvision'), '--demo', 'tui']
redirected = subprocess.run(command, stdin=subprocess.DEVNULL, capture_output=True, timeout=10)
assert redirected.returncode == 2 and b'terminal is required' in redirected.stderr


def wait_for(master, marker):
    output = b''
    deadline = time.monotonic() + 10
    while marker not in output:
        remaining = deadline - time.monotonic()
        assert remaining > 0, output
        if select.select([master], [], [], remaining)[0]:
            output += os.read(master, 8192)
    return output


for termination in (None, signal.SIGINT, signal.SIGTERM, signal.SIGHUP):
    master, slave = pty.openpty()
    original = termios.tcgetattr(slave)
    fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack('HHHH', 4, 30, 0, 0))
    process = subprocess.Popen(command, stdin=slave, stdout=slave, stderr=slave)
    try:
        output = wait_for(master, b'r Refresh')
        assert b'\x1b[?1049h' in output
        if termination is None:
            fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack('HHHH', 10, 70, 0, 0))
            process.send_signal(signal.SIGWINCH)
            wait_for(master, b'r Refresh')
            os.write(master, b'q')
        else:
            process.send_signal(termination)
        output = wait_for(master, b'\x1b[?1049l')
        assert b'\x1b[?25h' in output
        assert process.wait(timeout=10) == (128 + termination if termination else 0), output
        assert termios.tcgetattr(slave) == original
    finally:
        if process.poll() is None:
            process.terminate()
            process.wait(timeout=10)
        os.close(slave)
        os.close(master)
print('PASS terminal resize, non-TTY rejection and restoration on q, SIGINT, SIGTERM and SIGHUP')


def oauth(provider, expected):
    master, slave = pty.openpty()
    original = termios.tcgetattr(slave)
    process = subprocess.Popen(
        ['gjs', '-m', 'tests/terminalOAuth.js', provider, expected],
        stdin=slave, stdout=slave, stderr=slave,
        env={**os.environ, 'SSH_CONNECTION': 'test-fixture'}
    )
    try:
        import re
        import urllib.parse
        opening = wait_for(master, b'provider code.')
        code = 'SYNTHETIC-INPUT-CODE-01'
        if expected == 'success':
            if provider != 'claude':
                url = re.search(rb'https://[^\s]+', opening)[0].decode()
                query = urllib.parse.parse_qs(urllib.parse.urlsplit(url).query)
                callback = query['redirect_uri'][0]
                code = callback + '?' + urllib.parse.urlencode({'code': code, 'state': query['state'][0]})
            os.write(master, (code + '\n').encode())
        elif expected == 'cancelled':
            process.send_signal(signal.SIGINT)
        closing = wait_for(master, b'PASS terminal OAuth')
        assert process.wait(timeout=10) == 0, closing
        assert b'SYNTHETIC-INPUT-CODE-01' not in opening + closing
        assert b'synthetic-opaque-access' not in opening + closing
        assert termios.tcgetattr(slave) == original
    finally:
        if process.poll() is None:
            process.terminate()
            process.wait(timeout=10)
        os.close(master)
        os.close(slave)


for name in ('codex', 'claude', 'antigravity'):
    oauth(name, 'success')
oauth('codex', 'timeout')
oauth('codex', 'cancelled')
print('PASS SSH OAuth paste for three providers, cancellation, timeout and secret echo isolation')

master, slave = pty.openpty()
live = subprocess.Popen([os.path.join(repo, 'elfvision'), 'tui'], stdin=slave, stdout=slave, stderr=slave)
try:
    wait_for(master, b'a Accounts')
    os.write(master, b'a')
    wait_for(master, b'add PROVIDER')
    os.write(master, b'add command-code\n')
    wait_for(master, b'a Accounts')
    os.write(master, b'q')
    assert live.wait(timeout=10) == 0
    profile_file = os.path.join(os.environ['XDG_CONFIG_HOME'], 'elfvision', 'profile.json')
    import json
    with open(profile_file, encoding='utf-8') as profile_stream:
        assert json.load(profile_stream)['connectors'][0]['providerId'] == 'command-code'
finally:
    if live.poll() is None:
        live.terminate()
        live.wait(timeout=10)
    os.close(master)
    os.close(slave)
print('PASS Live TUI creates a connector without opening a vault')
