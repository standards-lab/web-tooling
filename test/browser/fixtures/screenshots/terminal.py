# The screenshot tests' terminal: `python3 -I terminal.py <command>` runs `sh -c <command>` as
# the session leader of a new pseudo-terminal, which is its controlling terminal and its stdin and
# stdout, copies everything the terminal writes to this process's stdout until the terminal
# closes, and exits with the command's status, 128 plus the signal's number when a signal ended
# it. It reads nothing from its own stdin, so the terminal never gets input or an end of file.

import errno
import os
import pty
import sys


def run_in_pty(command):
    pid, terminal = pty.fork()
    if pid == 0:
        try:
            os.execvp("sh", ["sh", "-c", command])
        finally:
            os._exit(127)
    copy_terminal(terminal)
    _, status = os.waitpid(pid, 0)
    code = os.waitstatus_to_exitcode(status)
    return 128 - code if code < 0 else code


def copy_terminal(terminal):
    out = sys.stdout.buffer
    while True:
        try:
            data = os.read(terminal, 65536)
        except OSError as error:
            if error.errno != errno.EIO:
                raise
            return
        if not data:
            return
        out.write(data)
        out.flush()


sys.exit(run_in_pty(sys.argv[1]))
