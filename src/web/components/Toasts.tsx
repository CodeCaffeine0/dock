import { useEffect } from "react";
import { AlertTriangle, CheckCircle2, Info, X } from "lucide-react";
import { cx } from "../lib";

export interface ToastItem {
  id: number;
  level: "info" | "warn" | "error";
  message: string;
}

export function Toasts({ toasts, onDismiss }: { toasts: ToastItem[]; onDismiss: (id: number) => void }) {
  return (
    <div className="toast-stack" aria-live="polite">
      {toasts.map((toast) => (
        <div className={cx("toast", `toast-${toast.level}`)} key={toast.id}>
          <span className="toast-icon">
            {toast.level === "error" ? (
              <AlertTriangle size={15} />
            ) : toast.level === "warn" ? (
              <AlertTriangle size={15} />
            ) : (
              <CheckCircle2 size={15} />
            )}
          </span>
          <span className="toast-message">{toast.message}</span>
          <button type="button" className="toast-close" onClick={() => onDismiss(toast.id)} title="Dismiss">
            <X size={13} />
          </button>
        </div>
      ))}
    </div>
  );
}

export function useToastAutoDismiss(
  toasts: ToastItem[],
  dismiss: (id: number) => void,
): void {
  useEffect(() => {
    if (!toasts.length) return;
    const timers = toasts.map((toast) =>
      setTimeout(() => dismiss(toast.id), toast.level === "error" ? 7000 : 4200),
    );
    return () => timers.forEach(clearTimeout);
  }, [toasts, dismiss]);
}
