import React, { useEffect, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  ExternalLink,
  FileText,
  FolderSearch,
  RefreshCw,
  X,
} from "lucide-react";
import { api } from "../api";
import type { LogIssueCategory, ModInfo, PlayerLogAnalysis } from "../types";

interface PlayerLogModalProps {
  modsById: Map<string, ModInfo>;
  defaultLogPath?: string | null;
  onClose: () => void;
  onJumpToMod: (pkgId: string) => void;
  onOpenLogFile: (path: string) => void;
  onNotify: (msg: string, kind?: "info" | "success" | "error") => void;
}

const CATEGORY_LABELS: Record<LogIssueCategory, string> = {
  assemblyLoadError: "Assembly Load",
  defLoadError: "XML Def Error",
  modError: "Mod Error",
  runtimeError: "Runtime Error",
  duplicatePackageId: "Duplicate ID",
  otherError: "Other Error",
};

export const PlayerLogModal: React.FC<PlayerLogModalProps> = ({
  modsById,
  defaultLogPath,
  onClose,
  onJumpToMod,
  onOpenLogFile,
  onNotify,
}) => {
  const [analysis, setAnalysis] = useState<PlayerLogAnalysis | null>(null);
  const [customLogPath, setCustomLogPath] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [tab, setTab] = useState<"culprits" | "duplicates" | "recent">("culprits");

  const runAnalysis = async (pathOverride?: string | null) => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const target = pathOverride !== undefined ? pathOverride : customLogPath;
      const res = target
        ? await api.analyzePlayerLogPath(target)
        : await api.analyzePlayerLog();
      setAnalysis(res);
    } catch (e) {
      const msg = String(e);
      setErrorMsg(msg);
      onNotify(msg, "error");
    } finally {
      setLoading(false);
    }
  };

  const handleOpenLogPicker = async () => {
    try {
      const picked = await api.pickFile(
        "Open RimWorld Log File",
        analysis?.logPath ?? defaultLogPath ?? null,
        "Log Files",
        ["log", "txt"]
      );
      if (!picked) return;
      setCustomLogPath(picked);
      await runAnalysis(picked);
    } catch (e) {
      onNotify(`Failed to open log file: ${String(e)}`, "error");
    }
  };

  useEffect(() => {
    runAnalysis(null);
  }, []);

  const formatSize = (bytes: number) =>
    bytes >= 1024 * 1024
      ? `${(bytes / (1024 * 1024)).toFixed(2)} MB`
      : `${(bytes / 1024).toFixed(1)} KB`;

  return (
    <div className="overlay-backdrop" onClick={onClose}>
      <div className="modal-card wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title">
            <FileText size={14} />
            <span>Player.log Error Analyzer</span>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <button
              className="btn btn-sm"
              onClick={handleOpenLogPicker}
              disabled={loading}
              title="Open Player-prev.log or any RimWorld .log / .txt file"
            >
              <FolderSearch size={12} /> Open Log File...
            </button>
            <button
              className="btn btn-icon btn-ghost"
              onClick={() => runAnalysis()}
              disabled={loading}
              title="Re-analyze current log file"
            >
              <RefreshCw size={13} className={loading ? "spin" : ""} />
            </button>
            <button className="btn btn-icon btn-ghost" onClick={onClose} aria-label="Close">
              <X size={14} />
            </button>
          </div>
        </div>

        {analysis && (
          <div className="tab-strip">
            <button
              className={`tab-btn ${tab === "culprits" ? "active" : ""}`}
              onClick={() => setTab("culprits")}
            >
              Suspected Culprits ({analysis.culprits.length})
            </button>
            <button
              className={`tab-btn ${tab === "duplicates" ? "active" : ""}`}
              onClick={() => setTab("duplicates")}
            >
              Duplicate IDs ({analysis.duplicatePackageIds.length}) · Failed Assemblies (
              {analysis.failedAssemblies.length})
            </button>
            <button
              className={`tab-btn ${tab === "recent" ? "active" : ""}`}
              onClick={() => setTab("recent")}
            >
              Distinct Errors ({analysis.recentErrors.length})
            </button>
          </div>
        )}

        <div className="modal-body">
          {loading ? (
            <div className="empty-list" style={{ padding: 36 }}>
              Scanning RimWorld Player.log...
            </div>
          ) : errorMsg ? (
            <div className="diag-card error">
              <div style={{ fontWeight: 600 }}>Could not read Player.log</div>
              <div style={{ color: "var(--text-secondary)" }}>{errorMsg}</div>
            </div>
          ) : analysis ? (
            <>
              <div className="diff-stat-bar">
                <span className="mono" title={analysis.logPath}>
                  {analysis.logPath}
                </span>
                {analysis.gameVersion && (
                  <span className="mono" style={{ color: "var(--text-secondary)" }}>
                    v{analysis.gameVersion}
                  </span>
                )}
                <span>{formatSize(analysis.fileSizeBytes)}</span>
                <span>{analysis.totalLines.toLocaleString()} lines</span>
                <span className="status-err">
                  {analysis.errorLines.toLocaleString()} errors
                </span>
                <span style={{ color: "var(--warn)" }}>
                  {analysis.warningLines.toLocaleString()} warnings
                </span>
              </div>

              {tab === "culprits" && (
                analysis.culprits.length === 0 ? (
                  <div className="empty-list" style={{ padding: 32 }}>
                    No mod errors, failed assemblies, or duplicate IDs detected in Player.log.
                  </div>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    {analysis.culprits.map((c, idx) => (
                      <div
                        key={`${c.category}-${c.label}-${idx}`}
                        className={`diag-card ${
                          c.category === "duplicatePackageId" ? "warning" : "error"
                        }`}
                      >
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: 8,
                          }}
                        >
                          <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
                            {c.category === "duplicatePackageId" ? (
                              <AlertTriangle size={12} color="var(--warn)" />
                            ) : (
                              <AlertCircle size={12} color="var(--error)" />
                            )}
                            {c.matchedPackageId ? (
                              <button
                                className="link-btn"
                                style={{ fontWeight: 600 }}
                                onClick={() => {
                                  onJumpToMod(c.matchedPackageId!);
                                  onClose();
                                }}
                                title={`Jump to ${c.matchedPackageId}`}
                              >
                                {modsById.get(c.matchedPackageId)?.name ?? c.label}
                              </button>
                            ) : (
                              <span style={{ fontWeight: 600 }}>{c.label}</span>
                            )}
                            <span className="src-tag">{CATEGORY_LABELS[c.category]}</span>
                          </div>

                          <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
                            <span className="mono" style={{ color: "var(--text-secondary)" }}>
                              {c.count}x · line {c.firstLine}
                            </span>
                            {c.matchedPackageId && (
                              <button
                                className="btn btn-xs"
                                onClick={() => {
                                  onJumpToMod(c.matchedPackageId!);
                                  onClose();
                                }}
                              >
                                Focus Mod
                              </button>
                            )}
                          </div>
                        </div>
                        <div className="mono" style={{ color: "var(--text-secondary)", fontSize: 11 }}>
                          {c.sampleMessage}
                        </div>
                      </div>
                    ))}
                  </div>
                )
              )}

              {tab === "duplicates" && (
                <>
                  <div className="detail-section">
                    <div className="detail-section-hdr">
                      <span>Failed Assemblies ({analysis.failedAssemblies.length})</span>
                    </div>
                    {analysis.failedAssemblies.length === 0 ? (
                      <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
                        No ReflectionTypeLoadException assembly failures detected.
                      </div>
                    ) : (
                      <div className="edge-list">
                        {analysis.failedAssemblies.map((asm) => (
                          <div key={asm} className="edge-row">
                            <span className="mono" style={{ color: "#e29090" }}>
                              {asm}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="detail-section">
                    <div className="detail-section-hdr">
                      <span>
                        Duplicate packageIds Logged at Startup ({analysis.duplicatePackageIds.length})
                      </span>
                    </div>
                    {analysis.duplicatePackageIds.length === 0 ? (
                      <div style={{ fontSize: 11.5, color: "var(--text-muted)" }}>
                        No duplicate packageId errors logged.
                      </div>
                    ) : (
                      <div className="edge-list">
                        {analysis.duplicatePackageIds.map((pkg) => {
                          const norm = pkg.toLowerCase();
                          const matched = modsById.get(norm);
                          return (
                            <div key={pkg} className="edge-row">
                              <div>
                                {matched ? (
                                  <button
                                    className="link-btn"
                                    onClick={() => {
                                      onJumpToMod(matched.packageId);
                                      onClose();
                                    }}
                                  >
                                    {matched.name}{" "}
                                    <span className="mono" style={{ color: "var(--text-muted)" }}>
                                      ({pkg})
                                    </span>
                                  </button>
                                ) : (
                                  <span className="mono">{pkg}</span>
                                )}
                              </div>
                              {matched && (
                                <button
                                  className="btn btn-xs"
                                  onClick={() => {
                                    onJumpToMod(matched.packageId);
                                    onClose();
                                  }}
                                >
                                  Focus
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </>
              )}

              {tab === "recent" && (
                analysis.recentErrors.length === 0 ? (
                  <div className="empty-list" style={{ padding: 32 }}>
                    No distinct [Verse] error lines captured.
                  </div>
                ) : (
                  <div className="edge-list">
                    {analysis.recentErrors.map((line, i) => (
                      <div key={i} className="edge-row">
                        <span className="mono" style={{ color: "var(--text-secondary)" }}>
                          {line}
                        </span>
                      </div>
                    ))}
                  </div>
                )
              )}
            </>
          ) : null}
        </div>

        <div className="modal-footer">
          {analysis && (
            <button
              className="btn"
              onClick={() => onOpenLogFile(analysis.logPath)}
            >
              <ExternalLink size={12} /> Open Externally
            </button>
          )}
          <button className="btn btn-primary" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
