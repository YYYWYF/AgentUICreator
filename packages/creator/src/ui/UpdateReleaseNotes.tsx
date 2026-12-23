import type { ReactNode } from "react";
import compare from "semver/functions/compare.js";
import { useCreatorLocale, formatLocaleMessage } from "./i18n/locale.js";
import { creatorDisplayText } from "./product-presentation.js";

export interface UpdateReleaseEntry { version: string; content: ReactNode; pluginId?: string; pluginName?: string }

export function BreakingChanges({ changes }: { changes: { kind: string; summary: string }[] }) {
  const messages = useCreatorLocale().pluginUpdates;
  const warnings = changes.filter(change => change.kind === "breaking");
  if (!warnings.length) return null;
  return <div className="creator-update-warning-text" role="note">
    <p>{messages.earlierBreakingChanges}</p>
    <ul className="creator-release-notes">{warnings.map((change, index) => <li key={index}>{creatorDisplayText(change.summary)}</li>)}</ul>
  </div>;
}

/** Shared presentation for official packages and independently updated Plugins. */
export function UpdateReleaseNotes({ entries, currentVersion, targetVersion, versions = [], historyOnly = false, emptyMessage }: {
  entries: UpdateReleaseEntry[]; currentVersion: string | null; targetVersion: string; versions?: string[]; historyOnly?: boolean; emptyMessage?: string | undefined;
}) {
  const messages = useCreatorLocale().pluginUpdates;
  const older = [...new Set([...versions, ...entries.map(entry => entry.version)])]
    .filter(version => version !== targetVersion && (historyOnly || compare(version, targetVersion) < 0))
    .sort((a, b) => compare(b, a));
  const release = (version: string, latest = false) => {
    const groups = new Map<string, UpdateReleaseEntry[]>();
    for (const entry of entries.filter(entry => entry.version === version)) {
      const key = entry.pluginId ?? "";
      groups.set(key, [...(groups.get(key) ?? []), entry]);
    }
    return <section className="creator-release" key={version} aria-label={version}>
    <div className="creator-release-heading"><strong>{version}</strong>{latest ? <span className="creator-release-latest">{messages.latestVersion}</span> : null}</div>
    {groups.size ? [...groups].map(([id, changes]) => <div key={id} className="creator-release-plugin" data-plugin-id={id || undefined}>
      {id ? <h4>{changes[0]!.pluginName ?? id}</h4> : null}
      <ul className="creator-release-notes">{changes.map((entry, index) => <li key={index}>{entry.content}</li>)}</ul>
    </div>) : <p className="creator-update-muted">{emptyMessage ?? messages.noVersionNotes}</p>}
  </section>; };
  const history = (label: string, records: string[]) => records.length ? (
    <details className="creator-update-details creator-release-history">
      <summary>{label}</summary>
      {records.map(version => release(version))}
    </details>
  ) : null;
  if (historyOnly) return history(messages.viewVersionRecord, [targetVersion, ...older]);
  const intermediate: string[] = [];
  const installed: string[] = [];
  for (const version of older) {
    if (currentVersion && compare(version, currentVersion) > 0) intermediate.push(version);
    else installed.push(version);
  }
  return <div className="creator-release-list">
    {release(targetVersion, true)}
    {history(formatLocaleMessage(messages.intermediateVersions, intermediate.length), intermediate)}
    {history(currentVersion ? formatLocaleMessage(messages.historyThroughVersion, currentVersion) : messages.viewVersionRecord, installed)}
  </div>;
}
