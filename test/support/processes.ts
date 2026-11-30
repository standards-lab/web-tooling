// What a test reads of the system's processes, from ps, on Linux and macOS alike: whether a pid is
// running, a zombie counting as gone, as it is dead and only waits to be reaped; its parent; and
// the running members of a process group.

import { execFileSync } from "node:child_process";

const PS = process.platform === "darwin" ? "/bin/ps" : "ps";

interface Listed {
  pid: number;
  parent: number;
  group: number;
  state: string;
}

function listed(): Listed[] {
  return execFileSync(PS, ["-A", "-o", "pid=,ppid=,pgid=,stat="], { encoding: "utf8" })
    .split("\n")
    .filter((row) => row.trim())
    .map((row) => {
      const [pid, parent, group, state] = row.trim().split(/\s+/);
      return { pid: Number(pid), parent: Number(parent), group: Number(group), state };
    });
}

const live = ({ state }: Listed) => !/^[ZX]/.test(state);

/** Whether the process is running: it exists and is no zombie. */
export function running(pid: number): boolean {
  return listed().some((process) => process.pid === pid && live(process));
}

/** The process's parent's pid; undefined once it is gone. */
export function parent(pid: number): number | undefined {
  return listed().find((process) => process.pid === pid)?.parent;
}

/** The running processes of the group, by pid. */
export function members(group: number): number[] {
  return listed()
    .filter((process) => process.group === group && live(process))
    .map(({ pid }) => pid);
}
