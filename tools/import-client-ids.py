"""Write the OAuth client ids the extension needs to your local configuration.

    python3 -I tools/import-client-ids.py [--force] [codex ...]

For each provider this looks first for the client id the AI tool installed on this
computer uses (from its program or an isolated login prompt), then in that tool's
open-source code, and writes the result to
~/.config/gnome-ai-quota/providers.local.json (directory 0700, file 0600).

The ids are never printed, never go into the repository and are not read by the
extension from the AI tools while it runs (docs/adr/0002, 0009). To use another id,
edit the file by hand. An existing id is kept unless --force is given.
"""
import argparse
import fcntl
import json
import os
import pathlib
import pty
import re
import select
import shutil
import signal
import stat
# Only used to start the isolated login probe.
import subprocess  # nosec B404
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request

CONFIG = pathlib.Path(os.environ.get('XDG_CONFIG_HOME', pathlib.Path.home() / '.config')) / 'gnome-ai-quota' / 'providers.local.json'

# For each provider: the command of the local tool, the pattern of its client id in the
# program, and where its open-source code defines it (a raw file and a pattern).
PROVIDERS = {
    'codex': {
        'command': 'codex',
        'binary_pattern': rb'app_[A-Za-z0-9]{24}',
        'public_url': 'https://raw.githubusercontent.com/openai/codex/main/codex-rs/login/src/auth/manager.rs',
        'public_pattern': r'CLIENT_ID:\s*&str\s*=\s*"([^"]+)"',
        'id_pattern': r'^app_[A-Za-z0-9]{24}$',
    },
    'antigravity': {
        'command': 'agy',
        # A Google desktop-app client: an id and a secret, both in the program. Several ids and
        # secrets are in there, so a pair is only accepted after Google itself says it is one.
        'custom': 'google_pair',
    },
    'claude': {
        'command': 'claude',
        # Claude Code is not open source: the id sits next to the token address in its program.
        'binary_pattern': rb'TOKEN_URL:"https://platform\.claude\.com/v1/oauth/token".{0,900}?CLIENT_ID:"([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})"',
        'id_pattern': r'^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$',
    },
}


def candidate_binaries(command):
    """The tool's program files: the command itself and, for a script, the large
    executables of the package it belongs to."""
    path = shutil.which(command)
    if not path:
        return []
    real = pathlib.Path(path).resolve()
    found = [real]
    # Only inside the tool's own package (the folder with its package.json), never a wide
    # folder such as /usr or the home directory.
    home = pathlib.Path.home()
    package = next((folder for folder in real.parents if folder != home and (folder / 'package.json').is_file()), None)
    if package is None:
        return found
    for root, _dirs, files in os.walk(package):
        for name in files:
            file = pathlib.Path(root) / name
            try:
                if file.is_file() and file.stat().st_size > 1_000_000 and os.access(file, os.X_OK):
                    found.append(file)
            except OSError:
                pass
    return found


def looks_like_an_id(text):
    """A client id mixes upper case, lower case and digits; plain words that happen to
    start the same way do not."""
    body = text[4:]
    return bool(re.search(r'[a-z]', body) and re.search(r'[A-Z]', body) and re.search(r'[0-9]', body))


def from_binary(spec):
    """The id in the tool's own program, when exactly one candidate looks like an id. The
    program is what the command resolves to (a launcher script is followed to the real
    file), plus files in its package named like the command. Anything less certain falls
    through to the open-source code, if the tool has one."""
    pattern = re.compile(spec['binary_pattern'], re.DOTALL)
    candidates = candidate_binaries(spec['command'])
    for index, file in enumerate(candidates):
        if index > 0 and file.name != spec['command']:
            continue
        try:
            data = file.read_bytes()
        except OSError:
            continue
        found = set()
        for match in pattern.findall(data):
            value = match.decode() if isinstance(match, bytes) else match.decode()
            found.add(value)
        if 'id_pattern' in spec:
            found = {value for value in found if re.fullmatch(spec['id_pattern'], value)}
        else:
            found = {value for value in found if looks_like_an_id(value)}
        if len(found) == 1:
            return found.pop(), 'the installed program'
    return None, None


def _https_only_opener():
    """An opener that speaks https and nothing else: no file:, ftp: or custom scheme exists in
    it, so an address cannot be turned into a local file read. (urlopen would accept them.)"""
    opener = urllib.request.OpenerDirector()
    for handler in (urllib.request.HTTPSHandler(), urllib.request.HTTPErrorProcessor(),
                    urllib.request.HTTPDefaultErrorHandler()):
        opener.add_handler(handler)
    return opener


def open_https(target, timeout):
    url = target.full_url if isinstance(target, urllib.request.Request) else target
    if not url.startswith('https://'):
        raise ValueError('only https addresses are opened')
    return _https_only_opener().open(target, timeout=timeout)


AUTHORIZATION = {
    'antigravity': ('accounts.google.com', ('/o/oauth2/auth', '/o/oauth2/v2/auth'),
                    r'[0-9]{12,13}-[a-z0-9]{30,34}\.apps\.googleusercontent\.com', []),
    'codex': ('auth.openai.com', ('/oauth/authorize',), PROVIDERS['codex']['id_pattern'], ['login']),
    'claude': ('claude.com', ('/cai/oauth/authorize',), PROVIDERS['claude']['id_pattern'], ['auth', 'login']),
}


def harness_client_from_url(provider, value):
    if len(value) > 8192:
        return None
    host, paths, pattern, _ = AUTHORIZATION[provider]
    try:
        parsed = urllib.parse.urlsplit(value)
        if (parsed.scheme != 'https' or parsed.netloc != host or parsed.path not in paths):
            return None
        ids = urllib.parse.parse_qs(parsed.query).get('client_id', [])
        if len(ids) == 1 and re.fullmatch(pattern, ids[0]):
            return ids[0]
    except ValueError:
        pass
    return None


def write_probe_client(provider, argv, target):
    """Persist the matched application identifier alone, without the URL or its state."""
    for value in argv:
        client = harness_client_from_url(provider, value)
        if client is None:
            continue
        flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW
        try:
            descriptor = os.open(target, flags, 0o600)
        except FileExistsError:
            return
        with os.fdopen(descriptor, 'w', encoding='ascii') as output:
            output.write(client)
        return


def select_google_clients(identities, observed):
    if len(identities) == 1:
        return sorted(identities)
    return [observed] if observed in identities else []


def observe_harness_client(binary, provider):
    """Read the client identifier from a fresh, offline login without completing it."""
    bwrap = shutil.which('bwrap')
    if not bwrap:
        return None
    executable = '/' + PROVIDERS[provider]['command']
    # This path is inside bubblewrap and is backed by a fresh tmpfs.
    sandbox_tmp = '/tmp'  # nosec B108
    with tempfile.TemporaryDirectory(prefix='elfvision-oauth-discovery-') as directory:
        root = pathlib.Path(directory)
        result = root / 'result'
        result.mkdir(mode=0o700)
        (root / 'passwd').write_text(f'elfvision:x:{os.getuid()}:{os.getgid()}:Elfvision:/work:/bin/sh\n')
        helper = root / 'browser-probe'
        helper.write_text('#!/usr/bin/python3 -I\nimport runpy,sys\n'
                          'probe = runpy.run_path("/elfvision-import-client.py")\n'
                          f'probe["write_probe_client"]({provider!r}, sys.argv[1:], "/probe-result/client-id")\n')
        helper.chmod(0o700)
        command = [bwrap, '--die-with-parent', '--unshare-all', '--ro-bind', '/usr', '/usr',
                   '--symlink', 'usr/lib64', '/lib64', '--symlink', 'usr/lib', '/lib',
                   '--symlink', 'usr/bin', '/bin', '--dev', '/dev', '--proc', '/proc',
                   '--tmpfs', sandbox_tmp, '--ro-bind', str(root / 'passwd'), '/etc/passwd',
                   '--tmpfs', '/work', '--perms', '0700', '--dir', '/work/runtime',
                   '--ro-bind', str(helper), '/work/browser-probe',
                   '--symlink', 'browser-probe', '/work/xdg-open',
                   '--bind', str(result), '/probe-result', '--ro-bind', str(binary), executable, '--chdir', '/work',
                   '--ro-bind', str(pathlib.Path(__file__).resolve()), '/elfvision-import-client.py',
                   '--clearenv', '--setenv', 'HOME', '/work', '--setenv', 'XDG_RUNTIME_DIR', '/work/runtime',
                   '--setenv', 'PATH', '/work:/usr/bin', '--setenv', 'BROWSER', '/work/browser-probe',
                   '--setenv', 'TERM', 'xterm-256color', executable, *AUTHORIZATION[provider][3]]
        master, slave = pty.openpty()
        child = None
        try:
            # Fixed sandbox argv, with the installed executable mounted read-only.
            child = subprocess.Popen(command, stdin=slave, stdout=slave, stderr=slave, start_new_session=True)  # nosec B603
            deadline = time.monotonic() + 10
            output = b''
            selected = False
            while time.monotonic() < deadline:
                try:
                    fd = os.open(result / 'client-id', os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
                except FileNotFoundError:
                    pass
                else:
                    with os.fdopen(fd, 'rb') as source:
                        if not stat.S_ISREG(os.fstat(fd).st_mode):
                            return None
                        observed = source.read(129).decode('ascii', errors='replace')
                    if re.fullmatch(AUTHORIZATION[provider][2], observed):
                        return observed
                if select.select([master], [], [], 0.1)[0]:
                    output = (output + os.read(master, 65536))[-65536:]
                    if provider == 'antigravity' and not selected and b'Select login method' in output and b'Google OAuth' in output:
                        os.write(master, b'\r')
                        selected = True
                    for candidate in re.findall(rb'https://[^\s"<>\x1b]+', output):
                        observed = harness_client_from_url(provider, candidate.decode('ascii', errors='ignore'))
                        if observed:
                            return observed
                if child.poll() is not None:
                    break
        except (OSError, subprocess.SubprocessError):
            return None
        finally:
            if child and child.poll() is None:
                os.killpg(child.pid, signal.SIGTERM)
                try:
                    child.wait(timeout=1)
                except subprocess.TimeoutExpired:
                    os.killpg(child.pid, signal.SIGKILL)
                    child.wait()
            os.close(slave)
            os.close(master)
    return None


def google_pair(spec):
    """The id and secret of the Google client the installed program signs in with.

    Every candidate id is tried with every candidate secret against Google's token address
    with a made-up code: `invalid_grant` means the id and the secret belong together,
    `invalid_client` that they do not. This uses no account sign-in code or session token."""
    path = shutil.which(spec['command'])
    if not path:
        return None, None
    try:
        data = pathlib.Path(path).resolve().read_bytes()
    except OSError:
        return None, None
    ids = {m.decode() for m in re.findall(rb'[0-9]{12,13}-[a-z0-9]{30,34}\.apps\.googleusercontent\.com', data)}
    # Strings sit side by side in the program: a secret is the first 35 characters.
    secrets = {m.decode()[:35] for m in re.findall(rb'GOCSPX-[A-Za-z0-9_-]{20,}', data)}
    if not ids or not secrets or len(ids) > 16 or len(secrets) > 16:
        return None, None
    observed = observe_harness_client(pathlib.Path(path).resolve(), 'antigravity') if len(ids) > 1 else None
    candidates = select_google_clients(ids, observed)
    pairs = []
    for client_id in candidates:
        for secret in sorted(secrets):
            body = urllib.parse.urlencode({
                'grant_type': 'authorization_code', 'code': 'not-a-real-code', 'client_id': client_id,
                'client_secret': secret, 'redirect_uri': 'http://127.0.0.1:51121/oauth-callback', 'code_verifier': 'x' * 43,
            }).encode()
            request = urllib.request.Request('https://oauth2.googleapis.com/token', data=body,
                                             headers={'Content-Type': 'application/x-www-form-urlencoded'})
            try:
                open_https(request, timeout=15)
            except urllib.error.HTTPError as error:
                try:
                    verdict = json.loads(error.read().decode()).get('error')
                except ValueError:
                    verdict = None
                if verdict == 'invalid_grant':
                    pairs.append({'clientId': client_id, 'clientSecret': secret})
            except OSError:
                print(f'{spec["command"]}: could not reach Google to check the candidates (no network?)')
                return None, None
    # Only one pair is certain. Several would mean other Google clients in the program (a
    # cloud SDK, say), and the consent screen would then name the wrong application.
    if len(pairs) == 1:
        return pairs[0], 'the installed program, checked with Google'
    return None, None


def from_public_source(spec):
    if 'public_url' not in spec:
        return None, None
    try:
        with open_https(spec['public_url'], timeout=20) as reply:
            text = reply.read(2_000_000).decode('utf-8', 'replace')
    except OSError:
        return None, None
    match = re.search(spec['public_pattern'], text)
    # Whatever the page says, only a value shaped like this provider's ids is accepted.
    if match and re.fullmatch(spec['id_pattern'], match.group(1)):
        return match.group(1), 'the open-source code'
    return None, None


def read_configuration(path):
    try:
        descriptor = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    except FileNotFoundError:
        return {'version': 1, 'providers': {}}
    with os.fdopen(descriptor, 'r') as source:
        info = os.fstat(descriptor)
        if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid()
                or info.st_mode & 0o077 or info.st_size > 65536):
            raise ValueError('unsafe OAuth client configuration')
        data = json.load(source)
    if (not isinstance(data, dict) or data.get('version') != 1
            or not isinstance(data.get('providers'), dict)):
        raise ValueError('invalid OAuth client configuration')
    return data


def save_discoveries(path, discoveries, *, force=False):
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    info = path.parent.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o022:
        raise ValueError('unsafe OAuth client configuration directory')
    flags = os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW | os.O_NONBLOCK
    with os.fdopen(os.open(path.with_suffix('.lock'), flags, 0o600), 'r+') as lease:
        info = os.fstat(lease.fileno())
        if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
            raise ValueError('unsafe OAuth client configuration lock')
        fcntl.flock(lease, fcntl.LOCK_EX)
        data = read_configuration(path)
        saved = []
        for name, discovered in discoveries.items():
            old = data['providers'].get(name)
            entry = old if isinstance(old, dict) else {}
            if not force and entry.get('clientId') and ('clientSecret' not in discovered or entry.get('clientSecret')):
                continue
            data['providers'][name] = {**entry, **discovered}
            saved.append(name)
        if not saved:
            return saved
        temporary = None
        try:
            with tempfile.NamedTemporaryFile(mode='w', prefix='.providers-', dir=path.parent, delete=False) as out:
                temporary = pathlib.Path(out.name)
                json.dump(data, out, indent=2)
                out.write('\n')
                out.flush()
                os.fsync(out.fileno())
            os.replace(temporary, path)
        finally:
            if temporary is not None:
                temporary.unlink(missing_ok=True)
        return saved


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('providers', nargs='*', default=list(PROVIDERS))
    parser.add_argument('--force', action='store_true', help='replace an id that is already set')
    source = parser.add_mutually_exclusive_group()
    source.add_argument('--local-only', action='store_true', help='use the installed tool as the source')
    source.add_argument('--public-only', action='store_true', help=argparse.SUPPRESS)
    parser.add_argument('--output', type=pathlib.Path, default=CONFIG, help=argparse.SUPPRESS)
    args = parser.parse_args()

    unknown = [name for name in args.providers if name not in PROVIDERS]
    if unknown:
        sys.exit(f'unknown provider: {", ".join(unknown)}')

    try:
        data = read_configuration(args.output)
    except (OSError, ValueError):
        sys.exit('OAuth client configuration cannot be read securely')

    discoveries = {}
    sources = {}
    for name in args.providers:
        entry = data['providers'].get(name)
        if not isinstance(entry, dict):
            entry = {}
        needs_secret = PROVIDERS[name].get('custom') == 'google_pair'
        if entry.get('clientId') and (entry.get('clientSecret') or not needs_secret) and not args.force:
            print(f'{name}: already set, kept')
            continue
        spec = PROVIDERS[name]
        discovered = {}
        if args.public_only:
            client_id, source = from_public_source(spec)
        elif spec.get('custom') == 'google_pair':
            found, source = google_pair(spec)
            client_id = found['clientId'] if found else None
            if found:
                discovered['clientSecret'] = found['clientSecret']
        else:
            client_id, source = from_binary(spec)
            if not client_id:
                command = shutil.which(spec['command'])
                if command:
                    client_id = observe_harness_client(pathlib.Path(command).resolve(), name)
                    source = 'the installed tool’s sign-in'
            if not client_id and not args.local_only:
                client_id, source = from_public_source(spec)
        if not client_id:
            print(f'{name}: OAuth client configuration not found')
            continue
        discoveries[name] = {**discovered, 'clientId': client_id}
        sources[name] = source

    if discoveries:
        try:
            saved = save_discoveries(args.output, discoveries, force=args.force)
        except (OSError, ValueError):
            sys.exit('OAuth client configuration could not be updated securely')
        for name in discoveries:
            print(f'{name}: set from {sources[name]}' if name in saved else f'{name}: already set, kept')
        if saved:
            print(f'written to {args.output}')


if __name__ == '__main__':
    main()
