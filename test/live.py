"""Exercise ./pi-live with real PTYs, shpool and two offline Pi instances. Run: python3 test/live.py"""

import io
import json
import os
from pathlib import Path
import re
import shlex
import shutil
import signal
import subprocess
import tempfile
import time

import pexpect

ROOT = Path(__file__).resolve().parents[1]
LAUNCH = str(ROOT / 'pi-live')
SHPOOL = shutil.which('shpool') or str(Path.home() / '.cargo/bin/shpool')


def wait_for(check):
    end = time.monotonic() + 10
    while time.monotonic() < end:
        result = check()
        if result:
            return result
        time.sleep(.05)
    raise AssertionError(f'Timed out waiting for {check}; sessions: {rows()}')


def rows():
    return json.loads(subprocess.check_output([LAUNCH, '--list'], env=env, timeout=10))


def pool(*args):
    return subprocess.check_output([*base, *args], env=env, timeout=5)


def attached(name):
    return ' attached · ' in rows().get(name, '')


def pids_in_pool():
    return {s['shell_pid'] for s in json.loads(pool('list', '--json'))['sessions']}


def click(term, x, y):
    term.send(f'\x1b[<0;{x};{y}M\x1b[<0;{x};{y}m')


def terminal():
    term = pexpect.spawn(LAUNCH, cwd=str(work), env=env, dimensions=(32, 140), timeout=10, encoding='utf-8', codec_errors='replace')
    terminals.append(term)
    return term


def drain(term):
    # Pi can repaint the entire screen, including old status messages.
    until = time.monotonic() + .4
    while time.monotonic() < until and term.expect([pexpect.TIMEOUT, r'.+'], timeout=.05) != 0:
        pass


def bash_terminal():
    # Keep the outer PTY alive after the launcher exits, as a terminal tab would.
    term = pexpect.spawn('/bin/bash', ['--noprofile', '--norc', '-i'], cwd=str(work),
                         env={**env, 'PS1': 'trial$ '}, dimensions=(32, 140), timeout=10, encoding='utf-8')
    terminals.append(term)
    term.expect_exact('trial$ ')
    term.logfile_read = io.StringIO()
    # Mark the boundary before Readline enables its own bracketed paste mode.
    term.sendline(f'source {shlex.quote(str(ROOT / "live/pi.bash"))}; before=$(stty -g); pi; test "$before" = "$(stty -g)" && echo SHELL-"RESTORED"')
    return term


def check_shell(term):
    term.expect_exact('SHELL-RESTORED')
    output = term.logfile_read.getvalue().split('SHELL-RESTORED')[0]
    # A repaint can arrive before shpool finishes restoring the alternate screen.
    modes = {}
    assert 'ctx ' in output, 'Did not exercise the fullscreen footer'
    for event in re.finditer(r'\x1b\[\?([0-9;]+)([hl])|ctx ', output):
        if event[0] == 'ctx ':
            assert modes.get(1049), 'Pi drew its footer on the Bash screen'
        else:
            for number in event[1].split(';'):
                modes[int(number)] = event[2] == 'h'
    leaked = [n for n in (1000, 1002, 1003, 1004, 1006, 1049, 2004, 2026, 2031) if modes.get(n)]
    assert not leaked, f'Terminal modes left enabled: {leaked}'
    assert modes[7] and modes[25], 'Line wrap or cursor still disabled'
    term.expect_exact('trial$ ')
    term.send('unfinished input')
    term.expect_exact('unfinished input')
    term.sendcontrol('c')
    # Readline may redraw the prompt with cursor movement instead of printing it.
    term.expect_exact('^C')
    term.sendline('echo BASH-"WORKS"')
    term.expect_exact('BASH-WORKS')
    term.expect_exact('trial$ ')
    term.expect(pexpect.TIMEOUT, timeout=11)  # Two five-second footer updates.
    assert not term.before, f'Unexpected output after detach: {term.before[-200:]!r}'
    print('PASS restored Bash modes, Ctrl+C and input, no output across two footer refreshes')


def run():
    client = terminal()
    client.expect_exact('normal')
    first, = rows()
    # A crashed session can leave a label behind. It is not a live session.
    (state / 'pi-000000000000').write_text('idle · stale')
    client.send('/name alpha\r')
    wait_for(lambda: 'alpha' in rows()[first])
    client.send('istart\r')
    wait_for(lambda: 'working' in rows()[first] and (work / 'running').exists())
    client.send('\x1bn')  # Alt+N while the scripted model is running a tool
    wait_for(lambda: len(rows()) == 2)
    second, = set(rows()) - {first}
    wait_for(lambda: 'idle' in rows()[second])
    # A stable footer need not repaint after startup. Check before draining it.
    client.expect_exact('sessions 2', timeout=8)
    print('PASS footer ignores stale session files')
    drain(client)
    client.send('/name beta\r')
    wait_for(lambda: 'beta' in rows()[second])
    assert all(str(work) in label for label in rows().values())
    pids = pids_in_pool()
    assert len(pids) == 2
    for pid in pids:
        assert '/pi.slice/' in Path(f'/proc/{pid}/cgroup').read_text()
        assert os.getpriority(os.PRIO_PROCESS, pid) == 19
    print('PASS Alt+N while busy, same workspace, separate Pi processes in pi.slice')

    client.send('i')
    client.expect_exact('insert')
    client.send('draft-beta')
    client.send('\x1b')
    client.expect_exact('normal')
    client.send('\x1bs')
    client.expect_exact('sessions 2  history')
    client.send('\t')
    client.expect_exact('history ')
    client.send('\x1b')
    time.sleep(.3)
    assert attached(second)
    drain(client)
    client.send('\x1bs')
    client.expect_exact('sessions 2  history')
    client.expect_exact('alpha')
    drain(client)
    client.send('\x1b[A\r')  # Starts on beta; move up to alpha.
    client.expect_exact('running')
    wait_for(lambda: attached(first) and not attached(second))
    client.send('\x1b')
    client.expect_exact('normal')
    client.send('/sessions\r')
    client.expect_exact('sessions 2  history')
    wait_for(lambda: 'waiting' in rows()[first])
    drain(client)
    client.send('\x1b[B\r')  # Starts on alpha; move down to beta.
    wait_for(lambda: attached(second) and not attached(first))
    client.send('i')
    client.expect_exact('draft-beta')
    client.send('\x1b')
    client.expect_exact('normal')
    print('PASS Alt+S, Esc, /sessions while working, waiting state, unsent draft restored')

    for key, name in [('j', first), ('k', second), ('h', first), ('h', second)]:
        drain(client)
        client.send('\x1b' + key)
        wait_for(lambda: attached(name))
    print('PASS Alt+J/K wrap, Alt+H toggles, unsent draft survives')

    for y, name, marker in [(5, first, 'running'), (6, second, 'draft-beta')]:
        drain(client)
        click(client, 4, 32)  # Footer sessions, starting at the left edge.
        client.expect_exact('sessions 2  history')
        drain(client)
        click(client, 100, y)
        wait_for(lambda: attached(name))
        if marker == 'draft-beta':
            client.send('i')
            client.expect_exact(marker)
            client.send('\x1b')
            client.expect_exact('normal')
        else:
            client.expect_exact(marker)
    print('PASS clickable Sessions footer, live rows switch on one click')

    client.close(force=True)
    wait_for(lambda: not attached(second))
    (work / 'finish').touch()
    wait_for(lambda: (work / 'finished').exists() and 'idle' in rows()[first])
    assert pids_in_pool() == pids
    print('PASS closing terminal, background completion and same PIDs')

    client = bash_terminal()
    client.expect_exact('pi sessions')
    client.expect_exact('alpha')
    client.send('\r')
    client.expect_exact('done')
    other = terminal()
    other.expect_exact('pi sessions')
    other.send('\r')  # First available session; alpha is already attached.
    other.send('i')
    other.expect_exact('draft-beta')
    other.send('\x1b')
    client.send('/processes\r')  # Old command aliases the session picker.
    client.expect_exact('sessions 2  history')
    client.send('\x1b[B\r')
    client.expect_exact('attached in another terminal')
    assert attached(first) and attached(second)
    other.close(force=True)
    print('PASS no stealing a session from another terminal')
    client.send('/detach\r')
    check_shell(client)
    wait_for(lambda: not attached(first))
    assert len(rows()) == 2
    print('PASS startup picker, reattach, /detach')

    client = terminal()
    client.expect_exact('pi sessions')
    client.send('\r')
    client.expect_exact('done')
    client.send('/switch\r')
    client.expect_exact('sessions 2  history')
    client.send('bet')
    client.expect_exact('filter: bet')
    client.send('\r')
    wait_for(lambda: attached(second))
    client.send('i')
    client.expect_exact('draft-beta')
    client.send('\x1b')
    client.expect_exact('normal')
    client.send('\x1bk')
    client.expect_exact('done')
    print('PASS fuzzy session filter and switch back')
    client.send('/attach missing\r')
    client.expect_exact('Unknown session: missing')
    assert attached(first)
    drain(client)
    client.send('/attach ')
    client.expect_exact('→ beta')
    client.send('\t')
    client.expect_exact('/attach beta')
    client.send('\r')
    wait_for(lambda: attached(second))
    print('PASS /attach suggests live names, Tab completes the name')
    for keys, target in [('/prev', first), ('/next', second), ('/attach alpha', first)]:
        drain(client)
        client.send(keys + '\r')
        drain(client)
        wait_for(lambda: attached(target))
    print('PASS /attach by name, /prev and /next')
    client.send('/quit\r')
    client.expect(pexpect.EOF)
    wait_for(lambda: set(rows()) == {second})
    print('PASS /quit only ends selected Pi')

    other_dir = home / 'new workspace'
    other_dir.mkdir()
    client = terminal()
    client.expect_exact('pi sessions')
    client.send('\r')
    client.expect_exact('normal')
    client.send('i')
    client.expect_exact('draft-beta')
    client.send('\x1b')
    client.expect_exact('normal')
    client.send('/workspace ../new')
    client.expect_exact('→ new workspace/')
    client.send('\t')
    client.expect_exact('/workspace ../new workspace/')
    client.send('\r')
    wait_for(lambda: str(other_dir) in rows()[second])
    drain(client)
    client.send('\x1bn')
    wait_for(lambda: len(rows()) == 2 and all(str(other_dir) in label for label in rows().values()))
    print('PASS Alt+N follows /workspace, not the launcher’s initial directory')

    third, = set(rows()) - {second}
    drain(client)
    client.send('/live-new\r')
    wait_for(lambda: len(rows()) == 3 and all('idle' in label for label in rows().values()))
    fourth, = set(rows()) - {second, third}
    print('PASS /live-new creates a separate live session')
    # With three sessions, reversing direction and going back are no longer equivalent.
    for key, name in [('j', second), ('j', third), ('h', second), ('h', third), ('k', second), ('k', fourth)]:
        drain(client)
        client.send('\x1b' + key)
        wait_for(lambda: attached(name))
    print('PASS three sessions: forward, back, toggle, reverse wrap')


with tempfile.TemporaryDirectory() as tmp:
    home = Path(tmp)
    work = home / 'work {example}'
    state = home / 'pi-loadout'
    # Keep auto-started shpool, its sockets, logs and Pi state private, but use the real scope manager.
    (home / 'systemd').symlink_to(Path(os.environ['XDG_RUNTIME_DIR']) / 'systemd')
    agent = home / 'agent'
    for path in (work, agent):
        path.mkdir(mode=0o700)
    (agent / 'settings.json').write_text(json.dumps({'packages': [str(ROOT)], 'quietStartup': True, 'tuiMode': 'fullscreen'}))
    # The scripted provider's first response runs a bounded local tool, then it answers 'done'.
    command = 'touch running; for i in {1..300}; do test -e finish && break; sleep .1; done; touch finished'
    calls = json.dumps([{'name': 'bash', 'arguments': {'command': command}}])
    pi = home / 'pi'
    args = [shutil.which('pi'), '--no-session', '--no-mcp', '-ns', '-nc', '-e', str(ROOT / 'test/scripted-model.ts'), '--model', 'scripted/model']
    pi.write_text(f'#!/bin/sh\nexport SCRIPTED_CALLS={shlex.quote(calls)}\nexec {shlex.join(args)}\n')
    pi.chmod(0o700)
    env = {**os.environ, 'HOME': tmp, 'PATH': f'{tmp}:{Path(SHPOOL).parent}:{os.environ["PATH"]}',
           'TERM': 'xterm-256color', 'PI_CODING_AGENT_DIR': str(agent), 'XDG_RUNTIME_DIR': tmp, 'PI_OFFLINE': '1'}
    env.pop('PI_LIVE', None)
    base = [SHPOOL, '-D', '-s', str(state / 'pool.sock'), '-c', str(ROOT / 'live/shpool.toml')]
    terminals = []
    try:
        run()
    finally:
        (work / 'finish').touch()
        for term in terminals:
            term.close(force=True)
        pidfile = state / 'daemonized-shpool.pid'
        if pidfile.exists():
            try:
                for item in json.loads(pool('list', '--json'))['sessions']:
                    pool('kill', item['name'])
            finally:
                os.kill(int(pidfile.read_text()), signal.SIGTERM)
