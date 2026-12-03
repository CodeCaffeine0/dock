import { useState } from "react";
import { ShieldAlert, X, Check, Infinity as InfinityIcon } from "lucide-react";
import type { ApprovalRequest } from "../../shared/types";
import { riskLabel, toolLabel } from "../lib";

function formatArgs(args: Record<string, unknown>): string {
  if (!args || !Object.keys(args).length) return "";
  if (typeof args.command === "string") return `$ ${args.command}`;
  if (typeof args.path === "string" && Object.keys(args).length <= 2) {
    return Object.entries(args)
      .map(([k, v]) => `${k}: ${String(v)}`)
      .join("\n");
  }
  return JSON.stringify(args, null, 2);
}

export function ApprovalCard({
  approval,
  onDecide,
}: {
  approval: ApprovalRequest;
  onDecide: (decision: "allow" | "always" | "deny") => Promise<void>;
}) {
  const [busy, setBusy] = useState<"allow" | "always" | "deny" | null>(null);
  const details = formatArgs(approval.args);
  const decide = async (decision: "allow" | "always" | "deny") => {
    setBusy(decision);
    try {
      await onDecide(decision);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className={`approval-card risk-${approval.risk}`}>
      <div className="approval-head">
        <span className="approval-icon">
          <ShieldAlert size={18} />
        </span>
        <div className="approval-title">
          <strong>Approval needed</strong>
          <span>
            dock wants to use <b>{toolLabel(approval.tool)}</b>
          </span>
        </div>
        <span className={`risk-pill risk-${approval.risk}`}>{riskLabel(approval.risk)}</span>
      </div>
      <p className="approval-reason">{approval.reason}</p>
      {details && <pre className="approval-args">{details}</pre>}
      <div className="approval-actions">
        <button className="btn btn-primary" type="button" disabled={Boolean(busy)} onClick={() => decide("allow")}>
          {busy === "allow" ? <span className="btn-spinner" /> : <Check size={15} />}
          Allow once
        </button>
        <button className="btn" type="button" disabled={Boolean(busy)} onClick={() => decide("always")} title="Skip approvals for this tool in every session">
          {busy === "always" ? <span className="btn-spinner" /> : <InfinityIcon size={15} />}
          Always allow
        </button>
        <button className="btn btn-ghost btn-danger" type="button" disabled={Boolean(busy)} onClick={() => decide("deny")}>
          {busy === "deny" ? <span className="btn-spinner" /> : <X size={15} />}
          Deny
        </button>
      </div>
      <p className="approval-note">
        “Always allow” applies to <b>{toolLabel(approval.tool)}</b> everywhere. You can change this in Settings.
      </p>
    </div>
  );
}
