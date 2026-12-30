import type { ModInfo } from "../types";

const VERSION_TOKEN_RE = /^\d+\.\d+$/;

function matchesVersion(ver: string, mod?: ModInfo): boolean {
  if (!mod) return false;
  if (mod.isCore || mod.isDlc) return true;
  return mod.supportedVersions.some((v) => v.toLowerCase() === ver);
}

function matchesPositiveTerm(term: string, mod?: ModInfo, fallbackId?: string): boolean {
  if (VERSION_TOKEN_RE.test(term)) {
    return matchesVersion(term, mod);
  }
  const hay = mod
    ? `${mod.name} ${mod.packageId} ${mod.author} ${mod.publishedFileId ?? ""} ${mod.folderPath}`.toLowerCase()
    : (fallbackId ?? "").toLowerCase();
  return hay.includes(term);
}

export function matchModSearch(query: string, mod?: ModInfo, fallbackId?: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;

  const tokens = q.split(/\s+/).filter(Boolean);
  for (const token of tokens) {
    if (token.startsWith("-") && token.length > 1) {
      const negated = token.slice(1);
      if (VERSION_TOKEN_RE.test(negated)) {
        if (matchesVersion(negated, mod)) return false;
      } else {
        if (matchesPositiveTerm(negated, mod, fallbackId)) return false;
      }
    } else if (!matchesPositiveTerm(token, mod, fallbackId)) {
      return false;
    }
  }
  return true;
}
