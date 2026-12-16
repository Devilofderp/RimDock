import React, { useEffect, useState } from "react";
import { FileCode2, FolderInput, FolderSearch, Layers, RefreshCw, X } from "lucide-react";
import { api } from "../api";
import type { ModInfo, SaveFileInfo, SaveModlistResult } from "../types";

interface SavesModalProps {
  activeMods: string[];
  modsById: Map<string, ModInfo>;
  savesDir?: string | null;
  onClose: () => void;
  onApplyModList: (mods: string[], label: string) => void;
  onSaveAsPreset: (name: string, mods: string[]) => Promise<void>;
  onNotify: (msg: string, kind?: "info" | "success" | "error") => void;
}

function deriveColonyPresetName(fileName: string): string {
  const base = fileName.replace(/\.rws$/i, "");
  const parts = base.split("#");
  const candidate = parts.length > 1 ? parts[parts.length - 1] : base;
  return candidate.replace(/^[^A-Za-z0-9]+/, "").trim() || base.trim() || "Saved Colony";
}

export const SavesModal: React.FC<SavesModalProps> = ({
  activeMods,
  modsById,
  savesDir,
  onClose,
  onApplyModList,
  onSaveAsPreset,
  onNotify,
}) => {
  const [saves, setSaves] = useState<SaveFileInfo[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [externalSavePath, setExternalSavePath] = useState<string | null>(null);
  const [saveDetail, setSaveDetail] = useState<SaveModlistResult | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [presetName, setPresetName] = useState("");
  const [savingPreset, setSavingPreset] = useState(false);

  const loadSaves = async () => {
    setLoadingList(true);
    try {
      const list = await api.listSaves();
      setSaves(list);
      if (list.length > 0 && !selectedFile) {
        handleSelectSave(list[0].fileName, list[0].displayName);
      }
    } catch (e) {
      onNotify(`Failed to list save files: ${String(e)}`, "error");
    } finally {
      setLoadingList(false);
    }
  };

  useEffect(() => {
    loadSaves();
  }, []);

  const handleSelectSave = async (fileName: string, displayName?: string) => {
    setSelectedFile(fileName);
    setExternalSavePath(null);
    setPresetName(displayName?.trim() || deriveColonyPresetName(fileName));
    setLoadingDetail(true);
    try {
      const res = await api.readSaveModlist(fileName, activeMods);
      setSaveDetail(res);
    } catch (e) {
      onNotify(`Failed to read save header: ${String(e)}`, "error");
      setSaveDetail(null);
    } finally {
      setLoadingDetail(false);
    }
  };

  const handleBrowseSaveFile = async () => {
    try {
      const picked = await api.pickFile(
        "Select RimWorld Save File (.rws)",
        savesDir ?? null,
        "RimWorld Save Files",
        ["rws"]
      );
      if (!picked) return;
      setSelectedFile(null);
      setExternalSavePath(picked);
      setLoadingDetail(true);
      const res = await api.readSaveModlistPath(picked, activeMods);
      setSaveDetail(res);
      setPresetName(deriveColonyPresetName(res.fileName));
    } catch (e) {
      onNotify(`Failed to read save file: ${String(e)}`, "error");
      setSaveDetail(null);
    } finally {
      setLoadingDetail(false);
    }
  };

  const handleLoadAndSavePreset = async () => {
    if (!saveDetail || savingPreset) return;
    const trimmed = presetName.trim() || deriveColonyPresetName(saveDetail.fileName);
    setSavingPreset(true);
    try {
      await onSaveAsPreset(trimmed, saveDetail.modIds);
      onApplyModList(
        saveDetail.modIds,
        `Loaded ${saveDetail.modIds.length} mods & saved preset "${trimmed}"`
      );
      onClose();
    } catch (e) {
      onNotify(`Failed to save preset: ${String(e)}`, "error");
    } finally {
      setSavingPreset(false);
    }
  };

  const modDisplay = (pkgId: string) => modsById.get(pkgId)?.name ?? pkgId;

  const formatSize = (bytes: number) =>
    bytes >= 1024 * 1024
      ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
      : `${(bytes / 1024).toFixed(0)} KB`;

  return (
    <div className="overlay-backdrop" onClick={onClose}>
      <div className="modal-card wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title">
            <FileCode2 size={14} />
            <span>Load Modlist From Save (.rws)</span>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <button
              className="btn btn-sm"
              onClick={handleBrowseSaveFile}
              title="Browse for any RimWorld .rws save file on disk"
            >
              <FolderSearch size={12} /> Browse .rws File...
            </button>
            <button
              className="btn btn-icon btn-ghost"
              onClick={loadSaves}
              title="Refresh saves"
            >
              <RefreshCw size={13} />
            </button>
            <button className="btn btn-icon btn-ghost" onClick={onClose} aria-label="Close">
              <X size={14} />
            </button>
          </div>
        </div>

        <div className="modal-body">
          <div style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>
            Streams only the <span className="mono">&lt;meta&gt;</span> header of each{" "}
            <span className="mono">.rws</span> file to preview differences against your current
            Active list.
          </div>

          {loadingList ? (
            <div className="empty-list" style={{ padding: 32 }}>
              Scanning RimWorld Saves folder...
            </div>
          ) : saves.length === 0 && !externalSavePath ? (
            <div className="empty-list" style={{ padding: 32 }}>
              <div>
                No <span className="mono">.rws</span> save files found in RimWorld&apos;s Saves
                directory.
              </div>
              <button
                className="btn btn-sm"
                style={{ marginTop: 6 }}
                onClick={handleBrowseSaveFile}
              >
                <FolderSearch size={12} /> Browse .rws File...
              </button>
            </div>
          ) : (
            <div className="modal-split">
              <div className="modal-split-pane">
                {externalSavePath && (
                  <div
                    className="list-row-card selectable selected"
                    style={{ flexDirection: "column", alignItems: "flex-start", gap: 2 }}
                  >
                    <div
                      style={{
                        fontWeight: 600,
                        fontSize: 12,
                        width: "100%",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                      title={externalSavePath}
                    >
                      {saveDetail?.fileName || externalSavePath.split(/[\\/]/).pop()}
                    </div>
                    <div
                      className="mono"
                      style={{
                        fontSize: 10,
                        color: "var(--text-secondary)",
                        width: "100%",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                      title={externalSavePath}
                    >
                      External: {externalSavePath}
                    </div>
                  </div>
                )}
                {saves.map((s) => (
                  <div
                    key={s.fileName}
                    className={`list-row-card selectable ${
                      selectedFile === s.fileName ? "selected" : ""
                    }`}
                    style={{ flexDirection: "column", alignItems: "flex-start", gap: 2 }}
                    onClick={() => handleSelectSave(s.fileName, s.displayName)}
                  >
                    <div
                      style={{
                        fontWeight: 600,
                        fontSize: 12,
                        width: "100%",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                      title={s.fileName}
                    >
                      {s.displayName}
                    </div>
                    <div style={{ fontSize: 10.5, color: "var(--text-secondary)" }}>
                      {new Date(s.modifiedAt).toLocaleString()} · {formatSize(s.sizeBytes)}
                    </div>
                  </div>
                ))}
              </div>

              <div className="modal-split-pane">
                {loadingDetail ? (
                  <div className="empty-list">Reading save header...</div>
                ) : !saveDetail ? (
                  <div className="empty-list">Select a save file on the left to inspect.</div>
                ) : (
                  <>
                    <div className="diff-stat-bar">
                      <span>
                        <strong>{saveDetail.modIds.length}</strong> mods in save
                      </span>
                      {saveDetail.gameVersion && (
                        <span className="mono" style={{ color: "var(--text-secondary)" }}>
                          v{saveDetail.gameVersion}
                        </span>
                      )}
                      <span style={{ color: "#7cc496" }}>
                        +{saveDetail.added.length} added
                      </span>
                      <span style={{ color: "#e29090" }}>
                        -{saveDetail.removed.length} removed
                      </span>
                      <span style={{ color: "var(--warn)" }}>
                        {saveDetail.missingLocally.length} missing locally
                      </span>
                      <span style={{ color: "var(--text-secondary)" }}>
                        {saveDetail.reorderedCount} reordered
                      </span>
                    </div>

                    {saveDetail.missingLocally.length > 0 && (
                      <div className="detail-section">
                        <div className="detail-section-hdr" style={{ color: "var(--warn)" }}>
                          Missing Locally ({saveDetail.missingLocally.length})
                        </div>
                        <div className="edge-list">
                          {saveDetail.missingLocally.map((id) => (
                            <div key={id} className="edge-row">
                              <span className="mono" style={{ color: "#e2be72" }}>
                                {id}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {saveDetail.added.length > 0 && (
                      <div className="detail-section">
                        <div className="detail-section-hdr" style={{ color: "#7cc496" }}>
                          Will Be Activated ({saveDetail.added.length})
                        </div>
                        <div className="edge-list">
                          {saveDetail.added.slice(0, 80).map((id) => (
                            <div key={id} className="edge-row">
                              <span>{modDisplay(id)}</span>
                              <span className="mono" style={{ color: "var(--text-muted)" }}>
                                {id}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {saveDetail.removed.length > 0 && (
                      <div className="detail-section">
                        <div className="detail-section-hdr" style={{ color: "#e29090" }}>
                          Will Be Deactivated ({saveDetail.removed.length})
                        </div>
                        <div className="edge-list">
                          {saveDetail.removed.slice(0, 80).map((id) => (
                            <div key={id} className="edge-row">
                              <span>{modDisplay(id)}</span>
                              <span className="mono" style={{ color: "var(--text-muted)" }}>
                                {id}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {saveDetail.added.length === 0 &&
                      saveDetail.removed.length === 0 &&
                      saveDetail.reorderedCount === 0 && (
                        <div className="empty-list">
                          Save modlist matches your current Active load order identically.
                        </div>
                      )}
                  </>
                )}
              </div>
            </div>
          )}
        </div>

        <div className="modal-footer modal-footer-split">
          <div className="save-preset-inline">
            <input
              type="text"
              className="text-input save-preset-input"
              placeholder="Preset name (colony name)..."
              value={presetName}
              disabled={!saveDetail || savingPreset}
              onChange={(e) => setPresetName(e.target.value)}
              title="Preset name for Load & Save as Preset"
            />
            <button
              className="btn"
              disabled={!saveDetail || savingPreset}
              onClick={handleLoadAndSavePreset}
              title="Load this save's modlist and save it as a reusable preset"
            >
              <Layers size={13} /> {savingPreset ? "Saving..." : "Load & Save as Preset"}
            </button>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <button className="btn" disabled={savingPreset} onClick={onClose}>
              Cancel
            </button>
            {saveDetail && saveDetail.missingLocally.length > 0 && (
              <button
                className="btn"
                disabled={savingPreset}
                onClick={() => {
                  const installedOnly = saveDetail.modIds.filter((id) => modsById.has(id));
                  onApplyModList(
                    installedOnly,
                    `Loaded ${installedOnly.length} installed mods from ${saveDetail.fileName}`
                  );
                  onClose();
                }}
              >
                Load Installed Only ({saveDetail.modIds.length - saveDetail.missingLocally.length})
              </button>
            )}
            <button
              className="btn btn-primary"
              disabled={!saveDetail || savingPreset}
              onClick={() => {
                if (!saveDetail) return;
                onApplyModList(
                  saveDetail.modIds,
                  `Loaded ${saveDetail.modIds.length} mods from ${saveDetail.fileName}`
                );
                onClose();
              }}
            >
              <FolderInput size={13} /> Load Save Modlist
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
