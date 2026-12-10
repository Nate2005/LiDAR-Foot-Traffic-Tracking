import json
import sys
from collections import namedtuple
from types import SimpleNamespace

import pytest

from monitoring import monitor

Disk = namedtuple('Disk', 'total used free')

MEMINFO = 'MemTotal:       1000 kB\nMemAvailable:    250 kB\nSwapTotal: 0 kB\n'


class FakePath:
    """Stands in for pathlib.Path so /sys and /proc reads return canned text."""
    files = {
        '/sys/class/thermal/thermal_zone0/temp': '55000\n',
        '/proc/meminfo': MEMINFO,
        '/proc/uptime': '7200.5 100.0\n',
    }

    def __init__(self, path):
        self.path = str(path)

    def read_text(self):
        return self.files[self.path]


class FakeResponse:
    def __init__(self, status=200):
        self.status = status

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def close(self):
        pass


@pytest.fixture(autouse=True)
def no_sleep(monkeypatch):
    monkeypatch.setattr(monitor.time, 'sleep', lambda s: None)


# --- small checks ---

def test_check_url_ok(monkeypatch):
    monkeypatch.setattr(monitor.urllib.request, 'urlopen', lambda req, timeout: FakeResponse(200))
    ok, detail = monitor.check_url('http://x')
    assert ok and detail.startswith('200 in ')


def test_check_url_non_200_retries_then_fails(monkeypatch):
    calls = []

    def fake(req, timeout):
        calls.append(1)
        return FakeResponse(503)

    monkeypatch.setattr(monitor.urllib.request, 'urlopen', fake)
    assert monitor.check_url('http://x') == (False, 'HTTP 503')
    assert len(calls) == 2


def test_check_url_exception_is_reported(monkeypatch):
    def boom(req, timeout):
        raise OSError('connection refused')

    monkeypatch.setattr(monitor.urllib.request, 'urlopen', boom)
    assert monitor.check_url('http://x') == (False, 'connection refused')


def test_cpu_temp_and_memory_parsing(monkeypatch):
    monkeypatch.setattr(monitor, 'Path', FakePath)
    assert monitor.cpu_temp() == 55.0
    assert monitor.mem_available_pct() == 25.0


def test_throttled_flags(monkeypatch):
    monkeypatch.setattr(monitor, 'run', lambda cmd: SimpleNamespace(stdout='throttled=0x50005\n'))
    assert monitor.throttled_flags() == 0x50005

    def missing(cmd):
        raise FileNotFoundError('vcgencmd')

    monkeypatch.setattr(monitor, 'run', missing)
    assert monitor.throttled_flags() is None


# --- notifications ---

def test_send_ntfy_without_topic_does_nothing(monkeypatch):
    monkeypatch.delenv('NTFY_TOPIC', raising=False)
    assert monitor.send_ntfy('s', 'b', urgent=False) is False


def test_send_ntfy_posts_with_priority(monkeypatch):
    seen = {}

    def fake(req, timeout):
        seen['req'] = req
        return FakeResponse()

    monkeypatch.setenv('NTFY_TOPIC', 'my-topic')
    monkeypatch.setattr(monitor.urllib.request, 'urlopen', lambda req, timeout: fake(req, timeout))
    assert monitor.send_ntfy('Subject', 'Body', urgent=True) is True
    req = seen['req']
    assert req.full_url == 'https://ntfy.sh/my-topic'
    assert req.get_header('Priority') == 'high'
    assert req.get_header('Title') == 'Subject'
    assert req.data == b'Body'


def test_notify_falls_back_to_stdout(monkeypatch, capsys):
    monkeypatch.delenv('NTFY_TOPIC', raising=False)
    assert monitor.notify('Subj', 'Body', urgent=False) is False
    assert 'No notifications sent.' in capsys.readouterr().out


def test_notify_survives_ntfy_errors(monkeypatch, capsys):
    def boom(*args, **kwargs):
        raise OSError('down')

    monkeypatch.setattr(monitor, 'send_ntfy', boom)
    assert monitor.notify('Subj', 'Body', urgent=True) is False
    assert 'No notifications sent.' in capsys.readouterr().out


def test_notify_true_when_sent(monkeypatch):
    monkeypatch.setattr(monitor, 'send_ntfy', lambda s, b, u: True)
    assert monitor.notify('Subj', 'Body', urgent=False) is True


# --- state file ---

def test_state_roundtrip_and_missing_file(monkeypatch, tmp_path):
    monkeypatch.setattr(monitor, 'STATE_FILE', tmp_path / 'nested' / 'state.json')
    assert monitor.load_state() == {}
    monitor.save_state({'problems': ['a']})
    assert monitor.load_state() == {'problems': ['a']}


def test_corrupt_state_file_is_ignored(monkeypatch, tmp_path):
    path = tmp_path / 'state.json'
    path.write_text('{not json')
    monkeypatch.setattr(monitor, 'STATE_FILE', path)
    assert monitor.load_state() == {}


# --- collect ---

def healthy(monkeypatch, temp=55.0, flags=0, disk_used=50, mem=60.0, load=1.0, active='active'):
    monkeypatch.setattr(monitor, 'Path', FakePath)
    monkeypatch.setattr(monitor, 'run', lambda cmd: SimpleNamespace(stdout=active + '\n'))
    monkeypatch.setattr(monitor, 'check_url', lambda url: (True, '200 in 0.01s'))
    monkeypatch.setattr(monitor, 'cpu_temp', lambda: temp)
    monkeypatch.setattr(monitor, 'throttled_flags', lambda: flags)
    monkeypatch.setattr(monitor.shutil, 'disk_usage', lambda p: Disk(100, disk_used, 100 - disk_used))
    monkeypatch.setattr(monitor, 'mem_available_pct', lambda: mem)
    monkeypatch.setattr(monitor.os, 'getloadavg', lambda: (load, load, load))
    monkeypatch.setattr(monitor.os, 'cpu_count', lambda: 4)


def test_collect_all_healthy(monkeypatch):
    healthy(monkeypatch)
    problems, info = monitor.collect()
    assert problems == {}
    assert any(line.startswith('uptime: 2.0 h') for line in info)
    assert any(line.startswith('service nginx: active') for line in info)


def test_collect_reports_every_kind_of_problem(monkeypatch):
    healthy(monkeypatch, temp=85.0, flags=0x1, disk_used=90, mem=5.0, load=9.0, active='failed')
    monkeypatch.setattr(monitor, 'check_url', lambda url: (False, 'timeout'))
    problems, _ = monitor.collect()
    assert 'svc-nginx' in problems and 'svc-cloudflared' in problems
    assert 'url-website (local)' in problems
    assert 'critical' in problems['temp']
    assert 'Throttled' in problems['throttle']
    assert 'Disk' in problems['disk']
    assert 'Low memory' in problems['mem']
    assert 'High load' in problems['load']


def test_collect_warns_on_high_but_not_critical_temp(monkeypatch):
    healthy(monkeypatch, temp=72.0)
    problems, _ = monitor.collect()
    assert problems['temp'].startswith('CPU temperature high')


def test_collect_skips_throttle_when_unavailable(monkeypatch):
    healthy(monkeypatch, flags=None)
    problems, info = monitor.collect()
    assert 'throttle' not in problems
    assert not any(line.startswith('throttle flags') for line in info)


# --- main ---

@pytest.fixture
def run_main(monkeypatch, tmp_path):
    state = tmp_path / 'state.json'
    monkeypatch.setattr(monitor, 'STATE_FILE', state)
    monkeypatch.setattr(monitor, 'SUMMARY_HOUR', 99)   # never "daily summary time"
    sent = []

    def fake_notify(subject, body, urgent):
        sent.append({'subject': subject, 'body': body, 'urgent': urgent})
        return True

    monkeypatch.setattr(monitor, 'notify', fake_notify)

    def go(problems, *args):
        monkeypatch.setattr(monitor, 'collect', lambda: (problems, ['uptime: 1 h']))
        monkeypatch.setattr(sys, 'argv', ['monitor', *args])
        monitor.main()

    go.sent = sent
    go.state = state
    return go


def test_main_new_problem_sends_urgent_alert_and_saves_state(run_main):
    run_main({'svc-nginx': 'Service nginx is failed'})
    assert len(run_main.sent) == 1
    assert run_main.sent[0]['urgent'] is True
    assert '1 problems(s)' in run_main.sent[0]['subject']
    assert 'Service nginx is failed' in run_main.sent[0]['body']
    assert json.loads(run_main.state.read_text())['problems'] == ['svc-nginx']


def test_main_known_problem_is_not_urgent_again(run_main):
    run_main({'svc-nginx': 'down'})
    run_main({'svc-nginx': 'down'})
    assert [m['urgent'] for m in run_main.sent] == [True, False]


def test_main_reports_resolved_problems(run_main):
    run_main({'svc-nginx': 'down'})
    run_main({})
    last = run_main.sent[-1]
    assert 'RESOLVED:' in last['body'] and 'svc-nginx' in last['body']
    assert 'all OK' in last['subject']


def test_main_quiet_when_nothing_changed(run_main):
    run_main({})
    assert run_main.sent == []


def test_main_summary_flag_forces_a_report(run_main):
    run_main({}, '--summary')
    assert len(run_main.sent) == 1
    assert run_main.sent[0]['subject'].endswith('all OK (summary)')
    assert run_main.sent[0]['urgent'] is False


def test_main_daily_summary_sent_once_per_day(run_main, monkeypatch):
    monkeypatch.setattr(monitor, 'SUMMARY_HOUR', 0)
    run_main({})
    run_main({})
    assert len(run_main.sent) == 1


def test_main_failed_notification_does_not_save_state(run_main, monkeypatch):
    monkeypatch.setattr(monitor, 'notify', lambda s, b, urgent: False)
    run_main({'svc-nginx': 'down'})
    assert not run_main.state.exists()
