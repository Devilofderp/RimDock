import React, { useEffect, useState } from "react";
import { Copy, FolderInput, FolderOpen, Layers, Save, Trash2, Upload, X } from "lucide-react";
import { api } from "../api";
import type { ModProfile } from "../types";

interface ProfilesModalProps {
  initialTab?: "profiles" | "export" | "import";
  activeMods: string[];
  configDir?: string | null;
  onClose: () => void;
  onApplyModList: (mods: string[], label: string) => void;
  onPresetsChanged?: () => void;
  onNotify: (msg: string, kind?: "info" | "success" | "error") => void;
}

export const ProfilesModal: React.FC<ProfilesModalProps> = ({
  initialTab = "profiles",
  activeMods,
  configDir,
  onClose,
  onApplyModList,
  onPresetsChanged,
  onNotify,
}) => {
  const [tab, setTab] = useState<"profiles" | "export" | "import">(initialTab);
  const [profiles, setProfiles] = useState<ModProfile[]>([]);
  const [profileName, setProfileName] = useState("");
  const [exportFormat, setExportFormat] = useState<"xml" | "rml" | "json">("xml");
  const [exportText, setExportText] = useState("");
  const [importText, setImportText] = useState("");
  const [busy, setBusy] = useState(false);

  const refreshProfiles = async () => {
    try {
      setProfiles(await api.listProfiles());
    } catch (e) {
      onNotify(`Failed to list presets: ${String(e)}`, "error");
    }
  };

  useEffect(() => {
    refreshProfiles();
  }, []);

  useEffect(() => {
    if (tab === "export") {
      api
        .exportModlist(activeMods, exportFormat)
        .then(setExportText)
        .catch((e) => onNotify(`Export failed: ${String(e)}`, "error"));
    }
  }, [tab, exportFormat, activeMods]);

  const handleSaveProfile = async () => {
    if (!profileName.trim()) return;
    setBusy(true);
    try {
      await api.saveProfile(profileName.trim(), activeMods);
      setProfileName("");
      await refreshProfiles();
      onPresetsChanged?.();
      onNotify("Preset saved.", "success");
    } catch (e) {
      onNotify(`Save preset failed: ${String(e)}`, "error");
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteProfile = async (name: string) => {
    try {
      await api.deleteProfile(name);
      await refreshProfiles();
      onPresetsChanged?.();
      onNotify(`Deleted preset "${name}".`, "info");
    } catch (e) {
      onNotify(`Delete failed: ${String(e)}`, "error");
    }
  };

  const handleSaveExportAs = async () => {
    setBusy(true);
    try {
      const ext = exportFormat;
      const filterLabel =
        exportFormat === "xml"
          ? "RimWorld / RimPy XML"
          : exportFormat === "rml"
            ? "RimWorld Modlist (.rml)"
            : "RimDock JSON";
      const targetPath = await api.saveFile(
        "Save Exported Modlist",
        configDir ?? null,
        `RimDock-modlist.${ext}`,
        filterLabel,
        [ext]
      );
      if (!targetPath) return;
      await api.exportModlistFile(targetPath, exportFormat, activeMods);
      const fileName = targetPath.split(/[\\/]/).pop() || targetPath;
      onNotify(`Saved ${activeMods.length} mods to ${fileName}.`, "success");
    } catch (e) {
      onNotify(`Save export failed: ${String(e)}`, "error");
    } finally {
      setBusy(false);
    }
  };

  const handleImportNativeFile = async () => {
    setBusy(true);
    try {
      const picked = await api.pickFile(
        "Import Modlist File",
        configDir ?? null,
        "RimWorld Modlists",
        ["xml", "rml", "json", "txt"]
      );
      if (!picked) return;
      const mods = await api.importModlistFile(picked);
      const fileName = picked.split(/[\\/]/).pop() || picked;
      onApplyModList(mods, `Imported ${mods.length} mods from ${fileName}`);
      onClose();
    } catch (e) {
      onNotify(`Import failed: ${String(e)}`, "error");
    } finally {
      setBusy(false);
    }
  };

  const handleApplyImport = async () => {
    if (!importText.trim()) return;
    setBusy(true);
    try {
      const mods = await api.importModlist(importText);
      onApplyModList(mods, `Imported ${mods.length} mods`);
      onClose();
    } catch (e) {
      onNotify(`Import failed: ${String(e)}`, "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="overlay-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title">
            <Layers size={14} />
            <span>Presets &amp; Import / Export</span>
          </div>
          <button className="btn btn-icon btn-ghost" onClick={onClose} aria-label="Close">
            <X size={14} />
          </button>
        </div>

        <div className="tab-strip">
          <button
            className={`tab-btn ${tab === "profiles" ? "active" : ""}`}
            onClick={() => setTab("profiles")}
          >
            Saved Presets ({profiles.length})
          </button>
          <button
            className={`tab-btn ${tab === "export" ? "active" : ""}`}
            onClick={() => setTab("export")}
          >
            Export (.xml / .rml / .json)
          </button>
          <button
            className={`tab-btn ${tab === "import" ? "active" : ""}`}
            onClick={() => setTab("import")}
          >
            Import Modlist
          </button>
        </div>

        <div className="modal-body">
          {tab === "profiles" && (
            <>
              <div style={{ display: "flex", gap: 6 }}>
                <input
                  type="text"
                  className="text-input"
                  placeholder="New preset name (e.g. Medieval Run, Sci-Fi 1.7)..."
                  value={profileName}
                  onChange={(e) => setProfileName(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && handleSaveProfile()}
                />
                <button
                  className="btn btn-primary"
                  disabled={!profileName.trim() || busy}
                  onClick={handleSaveProfile}
                >
                  <Save size={13} /> Save Current ({activeMods.length})
                </button>
              </div>

              {profiles.length === 0 ? (
                <div className="empty-list" style={{ padding: 28 }}>
                  No saved presets yet. Save your active modlist above to switch playthroughs
                  quickly.
                </div>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  {profiles.map((p) => (
                    <div key={p.name} className="list-row-card">
                      <div>
                        <div style={{ fontWeight: 600 }}>{p.name}</div>
                        <div style={{ fontSize: 11, color: "var(--text-secondary)" }}>
                          {p.modCount} mods · Updated {new Date(p.updatedAt).toLocaleString()}
                        </div>
                      </div>
                      <div style={{ display: "flex", gap: 5 }}>
                        <button
                          className="btn btn-sm btn-primary"
                          onClick={() => {
                            onApplyModList(p.activeMods, `Loaded preset "${p.name}"`);
                            onClose();
                          }}
                        >
                          <FolderInput size={12} /> Load
                        </button>
                        <button
                          className="btn btn-sm btn-danger"
                          onClick={() => handleDeleteProfile(p.name)}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}

          {tab === "export" && (
            <>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                }}
              >
                <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
                  <button
                    className={`btn btn-sm ${exportFormat === "xml" ? "btn-primary" : ""}`}
                    onClick={() => setExportFormat("xml")}
                  >
                    RimPy XML (.xml)
                  </button>
                  <button
                    className={`btn btn-sm ${exportFormat === "rml" ? "btn-primary" : ""}`}
                    onClick={() => setExportFormat("rml")}
                  >
                    RimWorld (.rml)
                  </button>
                  <button
                    className={`btn btn-sm ${exportFormat === "json" ? "btn-primary" : ""}`}
                    onClick={() => setExportFormat("json")}
                  >
                    JSON (.json)
                  </button>
                </div>
                <div style={{ display: "flex", gap: 5 }}>
                  <button
                    className="btn btn-sm"
                    onClick={() => {
                      navigator.clipboard.writeText(exportText);
                      onNotify("Copied modlist to clipboard.", "success");
                    }}
                  >
                    <Copy size={12} /> Copy
                  </button>
                  <button
                    className="btn btn-sm btn-primary"
                    disabled={busy}
                    onClick={handleSaveExportAs}
                  >
                    <Save size={12} /> Save Export As...
                  </button>
                </div>
              </div>
              <textarea className="text-area" readOnly value={exportText} rows={14} />
            </>
          )}

          {tab === "import" && (
            <>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 8,
                }}
              >
                <span style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>
                  Import a RimPy/RimWorld <span className="mono">.xml</span>,{" "}
                  <span className="mono">.rml</span>, or <span className="mono">.json</span> file,
                  or paste a modlist below:
                </span>
                <button
                  className="btn btn-sm btn-primary"
                  disabled={busy}
                  onClick={handleImportNativeFile}
                >
                  <FolderOpen size={12} /> Import File...
                </button>
              </div>
              <textarea
                className="text-area"
                placeholder="Paste XML, RML, or JSON modlist here..."
                value={importText}
                onChange={(e) => setImportText(e.target.value)}
                rows={12}
              />
              <div style={{ display: "flex", justifyContent: "flex-end" }}>
                <button
                  className="btn btn-primary"
                  disabled={!importText.trim() || busy}
                  onClick={handleApplyImport}
                >
                  <Upload size={12} /> Apply Pasted Modlist
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
