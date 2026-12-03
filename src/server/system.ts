import os from "node:os";
import type { SystemSnapshot } from "../shared/types.js";
import { psJson } from "./util.js";

let lastCpu = os.cpus().map((c) => ({ idle: c.times.idle, total: Object.values(c.times).reduce((a, b) => a + b, 0) }));
let lastCpuPercent = 0;
let lastCpuAt = 0;

let diskCache: { at: number; disks: { name: string; total: number; free: number }[] } = {
  at: 0,
  disks: [],
};

function cpuPercent(): number {
  const now = Date.now();
  if (now - lastCpuAt < 400) return lastCpuPercent;
  const current = os.cpus().map((c) => ({
    idle: c.times.idle,
    total: Object.values(c.times).reduce((a, b) => a + b, 0),
  }));
  let idle = 0;
  let total = 0;
  for (let i = 0; i < current.length; i++) {
    idle += current[i].idle - (lastCpu[i]?.idle ?? 0);
    total += current[i].total - (lastCpu[i]?.total ?? 0);
  }
  lastCpu = current;
  lastCpuAt = now;
  lastCpuPercent = total > 0 ? Math.min(100, Math.max(0, Math.round((1 - idle / total) * 100))) : 0;
  return lastCpuPercent;
}

async function disks(): Promise<{ name: string; total: number; free: number }[]> {
  if (Date.now() - diskCache.at < 60_000 && diskCache.disks.length) return diskCache.disks;
  try {
    const data = await psJson<
      { DeviceID?: string; Size?: number; FreeSpace?: number } | { DeviceID?: string; Size?: number; FreeSpace?: number }[]
    >(
      `Get-CimInstance Win32_LogicalDisk -Filter "DriveType=3" | Select-Object DeviceID, Size, FreeSpace`,
      { timeoutMs: 8000 },
    );
    const list = Array.isArray(data) ? data : [data];
    diskCache = {
      at: Date.now(),
      disks: list
        .filter((d) => d && d.DeviceID)
        .map((d) => ({
          name: String(d.DeviceID),
          total: Number(d.Size) || 0,
          free: Number(d.FreeSpace) || 0,
        })),
    };
  } catch {
    diskCache = { at: Date.now(), disks: [] };
  }
  return diskCache.disks;
}

export async function systemSnapshot(workspace: string): Promise<SystemSnapshot> {
  const cpus = os.cpus();
  const total = os.totalmem();
  const free = os.freemem();
  return {
    platform: `${os.type()} ${os.release()}`,
    release: os.version(),
    hostname: os.hostname(),
    user: os.userInfo().username,
    cpu: {
      model: cpus[0]?.model?.trim() ?? "CPU",
      cores: cpus.length,
      percent: cpuPercent(),
    },
    memory: { total, free, used: total - free },
    uptime: os.uptime(),
    disks: await disks(),
    workspace,
  };
}
