import json
import math
import os
import pathlib
import subprocess
import time

command = [os.path.join(os.getcwd(), 'elfvision'), '--demo']
duration = float(os.environ.get('ELFVISION_RESOURCE_SECONDS', '0.3'))
warmup = float(os.environ.get('ELFVISION_RESOURCE_WARMUP', '0'))
repetitions = int(os.environ.get('ELFVISION_RESOURCE_REPETITIONS', '1'))
if not 0 < duration <= 300 or not 0 <= warmup <= 60 or not 1 <= repetitions <= 5:
    raise ValueError('Invalid resource benchmark duration, warmup or repetitions')


def spawn(verb):
    return subprocess.Popen(command + [verb], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def stop(process):
    if process.poll() is None:
        process.terminate()
    process.wait(timeout=65)


def wait_ready():
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        result = subprocess.run(command + ['watch', '--once'], capture_output=True, timeout=5)
        if result.returncode == 0:
            return
        time.sleep(0.05)
    raise AssertionError('Demo service did not become ready')


def resources(process):
    proc = pathlib.Path(f'/proc/{process.pid}')
    stat = (proc / 'stat').read_text().rsplit(')', 1)[1].split()
    cpu = (int(stat[11]) + int(stat[12])) / os.sysconf('SC_CLK_TCK')
    status = (proc / 'status').read_text().splitlines()
    switches = sum(int(line.split()[1]) for line in status if line.startswith(('voluntary_ctxt_switches:', 'nonvoluntary_ctxt_switches:')))
    smaps = (proc / 'smaps_rollup').read_text().splitlines()
    pss = next(int(line.split()[1]) for line in smaps if line.startswith('Pss:'))
    return cpu, switches, pss


def percentile(samples, fraction):
    if not samples:
        return None
    return sorted(samples)[math.ceil(len(samples) * fraction) - 1]


for repeat in range(repetitions):
    for clients in (0, 1, 2):
        service = spawn('serve')
        watchers = []
        try:
            wait_ready()
            watchers.extend(spawn('watch') for _ in range(clients))
            time.sleep(warmup)
            for scenario in ('idle', 'load'):
                started = time.monotonic()
                before = resources(service)
                latencies = []
                limited = 0
                if scenario == 'idle':
                    time.sleep(duration)
                else:
                    while time.monotonic() - started < duration:
                        request = time.monotonic()
                        result = subprocess.run(command + ['refresh', '--json'], capture_output=True, timeout=5)
                        assert result.returncode in (0, 5), result.stderr
                        if result.returncode == 0:
                            latencies.append((time.monotonic() - request) * 1000)
                        else:
                            limited += 1
                        time.sleep(min(duration, 0.2))
                elapsed = time.monotonic() - started
                cpu, switches, pss = resources(service)
                print(json.dumps(dict(repeat=repeat, clients=clients, scenario=scenario,
                    seconds=elapsed, cpuPercent=(cpu - before[0]) / elapsed * 100,
                    mainThreadContextSwitchesPerMinute=(switches - before[1]) / elapsed * 60,
                    servicePssKiB=pss, clientsPssKiB=sum(resources(watcher)[2] for watcher in watchers),
                    acceptedReceiptP95Ms=percentile(latencies, 0.95),
                    acceptedReceiptP99Ms=percentile(latencies, 0.99), limitedReceipts=limited)))
            stop(service)
            started = time.monotonic()
            service = spawn('serve')
            wait_ready()
            assert all(watcher.poll() is None for watcher in watchers)
            print(json.dumps(dict(repeat=repeat, clients=clients, scenario='recovery',
                newClientReadyMs=(time.monotonic() - started) * 1000)))
        finally:
            for child in watchers + [service]:
                stop(child)
