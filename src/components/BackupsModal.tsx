import React, { useEffect, useState } from "react";
import { History, RotateCcw, X } from "lucide-react";
import { api } from "../api";
import type { BackupEntry, ModsConfigData } from "../types";

interface BackupsModalProps {
  onClose: () => void;
  onRestored: (config: ModsConfigData, fileName: string) => void;
  onNotify: (msg: string, kind?: "info" | "success" | "error") => void;
}

export const BackupsModal: React.FC<BackupsModalProps> = ({
  onClose,
  onRestored,
  onNotify,
}) => {
  const [backups, setBackups] = useState<BackupEntry[]>([]);
  const [restoring, setRestoring] = useState<string | null>(null);

  useEffect(() => {
    api
      .listBackups()
      .then(setBackups)
      .catch((e) => onNotify(`Failed to list backups: ${String(e)}`, "error"));
  }, []);

  const handleRestore = async (entry: BackupEntry) => {
    setRestoring(entry.fileName);
    try {
      const cfg = await api.restoreBackup(entry.fileName);
      onRestored(cfg, entry.fileName);
      onClose();
    } catch (e) {
      onNotify(`Restore failed: ${String(e)}`, "error");
    } finally {
      setRestoring(null);
    }
  };

  const formatSize = (bytes: number) =>
    bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`;

  return (
    <div className="overlay-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <History size={16} color="var(--accent-cyan)" />
            <span className="modal-title">Rolling ModsConfig.xml Backups</span>
          </div>
          <button className="btn btn-icon btn-ghost" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>

        <div className="modal-body">
          <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
            RimDock automatically saves a snapshot of your previous{" "}
            <span className="mono">ModsConfig.xml</span> before every Save or Restore.
          </div>

          {backups.length === 0 ? (
            <div className="empty-list" style={{ padding: 32 }}>
              No rolling backups created yet. Your first Save will automatically create one.
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {backups.map((b) => (
                <div key={b.fileName} className="switch-row">
                  <div>
                    <div className="mono" style={{ fontWeight: 600 }}>
                      {b.fileName}
                    </div>
                    <div style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>
                      {b.activeModCount} active mods · {formatSize(b.sizeBytes)} ·{" "}
                      {new Date(b.createdAt).toLocaleString()}
                    </div>
                  </div>
                  <button
                    className="btn btn-sm btn-primary"
                    disabled={restoring !== null}
                    onClick={() => handleRestore(b)}
                  >
                    <RotateCcw size={12} />{" "}
                    {restoring === b.fileName ? "Restoring..." : "Restore"}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
