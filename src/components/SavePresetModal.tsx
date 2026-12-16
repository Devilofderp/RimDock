import React, { useEffect, useRef, useState } from "react";
import { Layers, Save, X } from "lucide-react";

interface SavePresetModalProps {
  activeModCount: number;
  initialName?: string;
  onCancel: () => void;
  onSave: (name: string) => Promise<void>;
}

export const SavePresetModal: React.FC<SavePresetModalProps> = ({
  activeModCount,
  initialName = "",
  onCancel,
  onSave,
}) => {
  const [name, setName] = useState(initialName);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  const handleSubmit = async () => {
    const trimmed = name.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    try {
      await onSave(trimmed);
      onCancel();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="overlay-backdrop" onClick={() => !busy && onCancel()}>
      <div className="modal-card compact" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title">
            <Layers size={14} />
            <span>Save Current as Preset</span>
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
          <div className="field-group">
            <label className="field-label" htmlFor="preset-name-input">
              Preset Name
            </label>
            <input
              id="preset-name-input"
              ref={inputRef}
              type="text"
              className="text-input"
              placeholder="e.g. Medieval Run, Sci-Fi 1.7, Vanilla+"
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") handleSubmit();
              }}
            />
          </div>
          <div style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>
            Saves your current load order ({activeModCount} active mod
            {activeModCount === 1 ? "" : "s"}) as a reusable preset.
          </div>
        </div>

        <div className="modal-footer">
          <button className="btn" disabled={busy} onClick={onCancel}>
            Cancel
          </button>
          <button
            className="btn btn-primary"
            disabled={!name.trim() || busy}
            onClick={handleSubmit}
          >
            <Save size={13} /> {busy ? "Saving..." : "Save Preset"}
          </button>
        </div>
      </div>
    </div>
  );
};
