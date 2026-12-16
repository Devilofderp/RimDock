import React, { useState } from "react";
import { Play, SlidersHorizontal, X } from "lucide-react";

interface LaunchArgsModalProps {
  launchArgs: string[];
  gameExecutable?: string | null;
  onClose: () => void;
  onSaveArgs: (args: string[]) => Promise<void>;
  onSaveAndLaunch: (args: string[]) => Promise<void>;
}

const COMMON_FLAGS = [
  { flag: "-popupwindow", label: "Borderless Window (-popupwindow)" },
  { flag: "-quicktest", label: "Quicktest Dev Map (-quicktest)" },
  { flag: "-disable-compute-shaders", label: "Disable Compute Shaders" },
];

export const LaunchArgsModal: React.FC<LaunchArgsModalProps> = ({
  launchArgs,
  gameExecutable,
  onClose,
  onSaveArgs,
  onSaveAndLaunch,
}) => {
  const [rawText, setRawText] = useState(launchArgs.join(" "));
  const [busy, setBusy] = useState(false);

  const parseArgs = (input: string): string[] =>
    input
      .trim()
      .split(/\s+/)
      .map((s) => s.trim())
      .filter(Boolean);

  const currentTokens = parseArgs(rawText);

  const toggleFlag = (flag: string) => {
    if (currentTokens.includes(flag)) {
      setRawText(currentTokens.filter((t) => t !== flag).join(" "));
    } else {
      setRawText([...currentTokens, flag].join(" "));
    }
  };

  const handleSave = async (andRun: boolean) => {
    setBusy(true);
    try {
      const parsed = parseArgs(rawText);
      if (andRun) {
        await onSaveAndLaunch(parsed);
      } else {
        await onSaveArgs(parsed);
      }
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="overlay-backdrop" onClick={onClose}>
      <div className="modal-card compact" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title">
            <SlidersHorizontal size={14} />
            <span>RimWorld Launch Arguments</span>
          </div>
          <button className="btn btn-icon btn-ghost" onClick={onClose} aria-label="Close">
            <X size={14} />
          </button>
        </div>

        <div className="modal-body">
          <div style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>
            Executable:{" "}
            <span className="mono">{gameExecutable || "Steam fallback (steam://rungameid/294100)"}</span>
          </div>

          <div className="detail-section">
            <div className="detail-section-hdr">Quick Toggles</div>
            {COMMON_FLAGS.map((item) => (
              <label
                key={item.flag}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 8,
                  cursor: "pointer",
                  fontSize: 12,
                }}
              >
                <input
                  type="checkbox"
                  className="toggle-checkbox"
                  checked={currentTokens.includes(item.flag)}
                  onChange={() => toggleFlag(item.flag)}
                />
                <span>{item.label}</span>
              </label>
            ))}
          </div>

          <div className="field-group">
            <label className="field-label">Command-Line Arguments</label>
            <input
              type="text"
              className="text-input mono"
              placeholder="-popupwindow -savedatafolder=..."
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
            />
          </div>
        </div>

        <div className="modal-footer">
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn" disabled={busy} onClick={() => handleSave(false)}>
            Save
          </button>
          <button
            className="btn btn-primary"
            disabled={busy}
            onClick={() => handleSave(true)}
          >
            <Play size={12} /> Save &amp; Run
          </button>
        </div>
      </div>
    </div>
  );
};
