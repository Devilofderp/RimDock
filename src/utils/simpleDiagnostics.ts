import type { DiagnosticIssue, DiagnosticSeverity, ModInfo } from "../types";

export interface SimpleDiagnosticItem {
  id: string;
  severity: DiagnosticSeverity;
  text: string;
  activatableTargetId?: string;
  activatableTargetName?: string;
}

function resolveModDisplayName(
  pkgId: string | null | undefined,
  fallbackDisplayName: string | null | undefined,
  modsById: Map<string, ModInfo>
): string {
  if (pkgId) {
    const installed = modsById.get(pkgId);
    if (installed?.name) return installed.name;
  }
  if (fallbackDisplayName && fallbackDisplayName.trim().length > 0) {
    return fallbackDisplayName.trim();
  }
  return pkgId ?? "another mod";
}

/**
 * Formats a diagnostic cleanly relative to `currentPkgId` for Simple Mode:
 * never repeats the selected mod's own name and never dumps raw packageIds
 * when a friendly display name exists.
 */
export function formatSimpleDiagnostic(
  issue: DiagnosticIssue,
  currentPkgId: string,
  modsById: Map<string, ModInfo>,
  gameVersionShort?: string | null
): string {
  const mod = modsById.get(currentPkgId);

  switch (issue.kind) {
    case "incompatible": {
      const otherId =
        issue.packageId === currentPkgId ? issue.targetPackageId : issue.packageId;
      const fallbackName =
        issue.packageId === currentPkgId ? issue.targetDisplayName : undefined;
      const otherName = resolveModDisplayName(otherId, fallbackName, modsById);
      return `This mod is marked incompatible with ${otherName}.`;
    }
    case "missingDependency": {
      const depName = resolveModDisplayName(
        issue.targetPackageId,
        issue.targetDisplayName,
        modsById
      );
      return `Requires ${depName}, which is not active.`;
    }
    case "versionMismatch": {
      const versions =
        mod && mod.supportedVersions.length > 0
          ? mod.supportedVersions.join(", ")
          : null;
      if (versions && gameVersionShort) {
        return `Made for RimWorld ${versions} (installed: ${gameVersionShort}).`;
      }
      if (versions) {
        return `Made for RimWorld ${versions}.`;
      }
      if (gameVersionShort) {
        return `Does not declare support for RimWorld ${gameVersionShort}.`;
      }
      return "Does not declare support for the installed RimWorld version.";
    }
    case "missingMod":
      return "Active in your load order, but not installed locally.";
    case "duplicatePackageId":
      return "Multiple copies of this mod are installed.";
    case "cycle":
      return "Load order conflict was resolved automatically.";
    case "loadOrderViolation": {
      const isTarget = issue.targetPackageId === currentPkgId;
      const otherId = isTarget ? issue.packageId : issue.targetPackageId;
      const fallbackName = isTarget ? undefined : issue.targetDisplayName;
      const otherName = resolveModDisplayName(otherId, fallbackName, modsById);
      return isTarget
        ? `Should load before ${otherName}.`
        : `Should load after ${otherName}.`;
    }
  }
}

/**
 * Returns the clean, deduplicated list of Simple Mode issues for a selected mod.
 */
export function getSimpleIssuesForMod(
  pkgId: string | null,
  mod: ModInfo | undefined,
  diagnostics: DiagnosticIssue[],
  modsById: Map<string, ModInfo>,
  activeSet: Set<string>,
  gameVersionShort?: string | null,
  hideVersionWarnings = false
): SimpleDiagnosticItem[] {
  if (!pkgId) return [];

  const relevant = diagnostics.filter(
    (d) =>
      (!hideVersionWarnings || d.kind !== "versionMismatch") &&
      (d.packageId === pkgId ||
        (d.kind === "incompatible" && d.targetPackageId === pkgId))
  );

  const items: SimpleDiagnosticItem[] = [];
  const seenText = new Set<string>();
  let hasVersionMismatch = false;
  let hasDuplicate = false;

  for (const d of relevant) {
    if (d.kind === "versionMismatch") hasVersionMismatch = true;
    if (d.kind === "duplicatePackageId") hasDuplicate = true;

    const text = formatSimpleDiagnostic(d, pkgId, modsById, gameVersionShort);
    if (seenText.has(text)) continue;
    seenText.add(text);

    const canActivate =
      d.kind === "missingDependency" &&
      Boolean(d.targetPackageId) &&
      modsById.has(d.targetPackageId!) &&
      !activeSet.has(d.targetPackageId!);

    const severity: DiagnosticSeverity =
      d.kind === "duplicatePackageId" ? "warning" : d.severity;

    items.push({
      id: d.id,
      severity,
      text,
      activatableTargetId: canActivate ? d.targetPackageId! : undefined,
      activatableTargetName: canActivate
        ? resolveModDisplayName(d.targetPackageId, d.targetDisplayName, modsById)
        : undefined,
    });
  }

  // Cover inactive mods that have version mismatch or duplicate installs cleanly.
  if (
    !hideVersionWarnings &&
    mod &&
    !mod.isCore &&
    !mod.isDlc &&
    !mod.supportedForGameVersion &&
    !hasVersionMismatch
  ) {
    const versions =
      mod.supportedVersions.length > 0 ? mod.supportedVersions.join(", ") : null;
    const text =
      versions && gameVersionShort
        ? `Made for RimWorld ${versions} (installed: ${gameVersionShort}).`
        : versions
          ? `Made for RimWorld ${versions}.`
          : gameVersionShort
            ? `Does not declare support for RimWorld ${gameVersionShort}.`
            : "Does not declare support for the installed RimWorld version.";
    if (!seenText.has(text)) {
      seenText.add(text);
      items.push({
        id: `inactive-version:${pkgId}`,
        severity: "warning",
        text,
      });
    }
  }

  if (mod?.hasDuplicateInstall && !hasDuplicate) {
    const text = "Multiple copies of this mod are installed.";
    if (!seenText.has(text)) {
      seenText.add(text);
      items.push({
        id: `inactive-dup:${pkgId}`,
        severity: "warning",
        text,
      });
    }
  }

  const rank = (s: DiagnosticSeverity) => (s === "error" ? 3 : s === "warning" ? 2 : 1);
  items.sort((a, b) => rank(b.severity) - rank(a.severity));
  return items;
}
