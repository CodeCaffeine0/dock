import { Activity, Cpu, FolderOpen, HardDrive, MemoryStick, Timer } from "lucide-react";
import type { SystemSnapshot } from "../../shared/types";
import { formatBytes, formatUptime } from "../lib";

function barClass(percent: number): string {
  if (percent >= 90) return "bar-danger";
  if (percent >= 70) return "bar-warn";
  return "bar-ok";
}

function Meter({
  icon,
  label,
  value,
  detail,
  percent,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  detail: string;
  percent: number;
}) {
  return (
    <div className="meter">
      <div className="meter-top">
        <span className="meter-label">
          {icon}
          {label}
        </span>
        <span className="meter-value">{value}</span>
      </div>
      <div className="meter-track">
        <span className={barClass(percent)} style={{ width: `${Math.min(100, Math.max(0, percent))}%` }} />
      </div>
      <div className="meter-detail">{detail}</div>
    </div>
  );
}

export function SystemPanel({
  system,
  onOpenWorkspace,
  onOpenAudit,
}: {
  system: SystemSnapshot | null;
  onOpenWorkspace: () => void;
  onOpenAudit: () => void;
}) {
  if (!system) {
    return (
      <section className="panel system-panel">
        <div className="panel-head">
          <div className="panel-title">
            <Cpu size={15} />
            <span>This PC</span>
          </div>
        </div>
        <div className="system-skeleton">
          <span />
          <span />
          <span />
        </div>
      </section>
    );
  }

  const memPercent = Math.round((system.memory.used / system.memory.total) * 100);
  const mainDisk = system.disks[0];

  return (
    <section className="panel system-panel">
      <div className="panel-head">
        <div className="panel-title">
          <Cpu size={15} />
          <span>This PC</span>
        </div>
        <span className="live-dot" title="Live">
          live
        </span>
      </div>

      <div className="machine-line">
        <strong>{system.hostname}</strong>
        <span>{system.user}</span>
      </div>

      <div className="meters">
        <Meter
          icon={<Cpu size={12} />}
          label="CPU"
          value={`${system.cpu.percent}%`}
          detail={`${system.cpu.cores} cores · ${system.cpu.model.replace(/\s+/g, " ").slice(0, 34)}`}
          percent={system.cpu.percent}
        />
        <Meter
          icon={<MemoryStick size={12} />}
          label="Memory"
          value={`${memPercent}%`}
          detail={`${formatBytes(system.memory.used)} of ${formatBytes(system.memory.total)}`}
          percent={memPercent}
        />
        {mainDisk && (
          <Meter
            icon={<HardDrive size={12} />}
            label={`Disk ${mainDisk.name}`}
            value={`${Math.round((mainDisk.free / mainDisk.total) * 100)}% free`}
            detail={`${formatBytes(mainDisk.free)} free of ${formatBytes(mainDisk.total)}`}
            percent={100 - (mainDisk.free / mainDisk.total) * 100}
          />
        )}
      </div>

      <div className="system-meta">
        <span>
          <Timer size={12} /> up {formatUptime(system.uptime)}
        </span>
        <span>{system.platform}</span>
      </div>

      <div className="panel-actions">
        <button className="panel-btn" type="button" onClick={onOpenWorkspace}>
          <FolderOpen size={14} /> Open workspace
        </button>
        <button className="panel-btn" type="button" onClick={onOpenAudit}>
          <Activity size={14} /> Activity
        </button>
      </div>
    </section>
  );
}
