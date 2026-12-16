import React, { useEffect, useState } from "react";
import { Copy, Download, FolderInput, Layers, Save, Trash2, Upload, X } from "lucide-react";
import { api } from "../api";
import type { ModProfile } from "../types";

interface ProfilesModalProps {
  initialTab?: "profiles" | "export" | "import";
  activeMods: string[];
  onClose: () => void;
  onApplyModList: (mods: string[], label: string) => void;
  onNotify: (msg: string, kind?: "info" | "success" | "error") => void;
}

export const ProfilesModal: React.FC<ProfilesModalProps> = ({
  initialTab = "profiles",
  activeMods,
  onClose,
  onApplyModList,
  onNotify,
}) => {
  const [tab, setTab] = useState<"profiles" | "export" | "import">(initialTab);
  const [profiles, setProfiles] = useState<ModProfile[]>([]);
  const [profileName, setProfileName] = useState("");
  const [exportFormat, setExportFormat] = useState<"xml" | "json">("xml");
  const [exportText, setExportText] = useState("");
  const [importText, setImportText] = useState("");
  const [busy, setBusy] = useState(false);

  const refreshProfiles = async () => {
    try {
      setProfiles(await api.listProfiles());
    } catch (e) {
      onNotify(`Failed to list profiles: ${String(e)}`, "error");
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
      onNotify("Profile saved.", "success");
    } catch (e) {
      onNotify(`Save profile failed: ${String(e)}`, "error");
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteProfile = async (name: string) => {
    try {
      await api.deleteProfile(name);
      await refreshProfiles();
      onNotify(`Deleted profile "${name}".`, "info");
    } catch (e) {
      onNotify(`Delete failed: ${String(e)}`, "error");
    }
  };

  const handleDownloadExport = () => {
    const ext = exportFormat === "xml" ? "xml" : "json";
    const blob = new Blob([exportText], {
      type: exportFormat === "xml" ? "application/xml" : "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `RimDock-modlist.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        setImportText(reader.result);
      }
    };
    reader.readAsText(file);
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
            <span>Profiles &amp; Import / Export</span>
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
            Named Profiles ({profiles.length})
          </button>
          <button
            className={`tab-btn ${tab === "export" ? "active" : ""}`}
            onClick={() => setTab("export")}
          >
            Export XML / JSON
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
                  placeholder="New profile name (e.g. Medieval Run, Sci-Fi 1.7)..."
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
                  No saved profiles yet. Save your active modlist above to switch playthroughs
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
                            onApplyModList(p.activeMods, `Loaded profile "${p.name}"`);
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
                <div style={{ display: "flex", gap: 5 }}>
                  <button
                    className={`btn btn-sm ${exportFormat === "xml" ? "btn-primary" : ""}`}
                    onClick={() => setExportFormat("xml")}
                  >
                    RimPy / RimWorld XML
                  </button>
                  <button
                    className={`btn btn-sm ${exportFormat === "json" ? "btn-primary" : ""}`}
                    onClick={() => setExportFormat("json")}
                  >
                    RimDock JSON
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
                  <button className="btn btn-sm btn-primary" onClick={handleDownloadExport}>
                    <Download size={12} /> Download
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
                  Paste a RimPy XML, RimWorld ModsConfig.xml, or JSON modlist, or load a file:
                </span>
                <label className="btn btn-sm" style={{ cursor: "pointer" }}>
                  <Upload size={12} /> Load File
                  <input
                    type="file"
                    accept=".xml,.json,.txt"
                    style={{ display: "none" }}
                    onChange={handleImportFile}
                  />
                </label>
              </div>
              <textarea
                className="text-area"
                placeholder="Paste XML or JSON modlist here..."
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
                  Apply Imported Modlist
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
