import React from "react";
import { AlertTriangle, Trash2, X } from "lucide-react";

export interface UnsubscribeTargetMod {
  packageId: string;
  name: string;
  publishedFileId: string;
  isActive: boolean;
}

interface UnsubscribeModalProps {
  targets: UnsubscribeTargetMod[];
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export const UnsubscribeModal: React.FC<UnsubscribeModalProps> = ({
  targets,
  busy,
  onCancel,
  onConfirm,
}) => {
  const count = targets.length;
  const activeCount = targets.filter((t) => t.isActive).length;

  return (
    <div className="overlay-backdrop" onClick={() => !busy && onCancel()}>
      <div className="modal-card compact" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title">
            <AlertTriangle size={14} color="var(--error)" />
            <span>
              {count === 1
                ? "Unsubscribe from Steam Workshop"
                : `Unsubscribe ${count} Workshop Mods`}
            </span>
          </div>
          <button
            className="btn btn-icon btn-ghost"
            disabled={busy}
            onClick={onCancel}
            aria-label="Close"
          >
            <X size={14} />
          </button>
        </div>

        <div className="modal-body">
          <div style={{ fontSize: 12, color: "var(--text-primary)", lineHeight: 1.45 }}>
            {count === 1 ? (
              <>
                Unsubscribe <strong>{targets[0].name}</strong> from your Steam Workshop
                subscriptions?
              </>
            ) : (
              <>
                Unsubscribe these <strong>{count}</strong> mods from your Steam Workshop
                subscriptions?
              </>
            )}
          </div>

          <div className="unsub-mod-list">
            {targets.map((t) => (
              <div key={t.packageId} className="unsub-mod-row">
                <span className="unsub-mod-name" title={t.name}>
                  {t.name}
                </span>
                <span className="mono" style={{ color: "var(--text-muted)", flexShrink: 0 }}>
                  #{t.publishedFileId}
                </span>
              </div>
            ))}
          </div>

          <div style={{ fontSize: 11.5, color: "var(--text-secondary)", lineHeight: 1.45 }}>
            Steam will remove the downloaded Workshop folder{count === 1 ? "" : "s"} from disk.
            {activeCount > 0 && (
              <>
                {" "}
                {activeCount === 1
                  ? "This mod will also be removed from your Active list."
                  : `${activeCount} active mods will also be removed from your Active list.`}
              </>
            )}
          </div>
        </div>

        <div className="modal-footer">
          <button className="btn" disabled={busy} onClick={onCancel}>
            Cancel
          </button>
          <button className="btn btn-danger" disabled={busy} onClick={onConfirm}>
            <Trash2 size={13} />
            {busy
              ? "Unsubscribing..."
              : count === 1
                ? "Unsubscribe"
                : `Unsubscribe (${count})`}
          </button>
        </div>
      </div>
    </div>
  );
};
