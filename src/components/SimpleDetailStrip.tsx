import React from "react";
import { ImageOff } from "lucide-react";
import type { DiagnosticSeverity, ModInfo } from "../types";

interface SimpleDetailStripProps {
  inspectedId: string | null;
  mod?: ModInfo;
  previewUrl: string | null;
  activeIndex: number; // -1 if inactive
  issueSeverity: DiagnosticSeverity | null;
  issueSummary?: string;
}

export const SimpleDetailStrip: React.FC<SimpleDetailStripProps> = ({
  inspectedId,
  mod,
  previewUrl,
  activeIndex,
  issueSeverity,
  issueSummary,
}) => {
  if (!inspectedId) {
    return (
      <div className="simple-detail-strip">
        <div className="simple-thumb">
          <ImageOff size={14} />
        </div>
        <div className="simple-detail-main">
          <div className="simple-detail-name" style={{ color: "var(--text-secondary)" }}>
            Select a mod
          </div>
          <div className="simple-detail-status">
            Double-click or drag mods between Inactive and Active. Switch to Advanced for the
            full RimPy workbench.
          </div>
        </div>
      </div>
    );
  }

  const verText = mod
    ? mod.supportedVersions.length > 0
      ? mod.supportedVersions.join(", ")
      : mod.isCore || mod.isDlc
        ? "Official"
        : "Unknown version"
    : "Not installed";

  const statusText = issueSummary
    ? issueSummary
    : mod?.hasDuplicateInstall
      ? "Duplicate installation detected (compatible copy selected)"
      : mod && !mod.supportedForGameVersion
        ? `Targets ${verText}`
        : activeIndex >= 0
          ? `Active at load order #${activeIndex + 1} — no issues detected`
          : "Inactive — double-click to activate";

  const statusClass =
    issueSeverity === "error"
      ? "error"
      : issueSeverity === "warning" || mod?.hasDuplicateInstall || (mod && !mod.supportedForGameVersion)
        ? "warning"
        : "ok";

  return (
    <div className="simple-detail-strip">
      <div className="simple-thumb">
        {previewUrl ? (
          <img src={previewUrl} alt={`${mod?.name ?? inspectedId} thumbnail`} />
        ) : (
          <ImageOff size={14} />
        )}
      </div>

      <div className="simple-detail-main">
        <div className="simple-detail-top">
          <span className="simple-detail-name">{mod?.name ?? inspectedId}</span>
          <span className="simple-detail-sub">
            by {mod?.author ?? "Unknown"} · {verText}
            {mod?.publishedFileId ? ` · Workshop ${mod.publishedFileId}` : ""}
          </span>
        </div>
        <div className={`simple-detail-status ${statusClass}`}>{statusText}</div>
      </div>
    </div>
  );
};
