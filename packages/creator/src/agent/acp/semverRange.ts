export interface ParsedSemver {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
  readonly prerelease: readonly (number | string)[];
}

const SEMVER_PATTERN = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/u;
const NUMERIC_ID = /^(?:0|[1-9]\d*)$/u;

export function parseSemver(raw: string): ParsedSemver | undefined {
  const match = SEMVER_PATTERN.exec(raw.trim());
  if (!match) return undefined;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  const prerelease = match[4]
    ? match[4].split(".").map(part => (NUMERIC_ID.test(part) ? Number(part) : part))
    : [];
  return { major, minor, patch, prerelease };
}

export function compareSemver(left: ParsedSemver, right: ParsedSemver): number {
  if (left.major !== right.major) return left.major - right.major;
  if (left.minor !== right.minor) return left.minor - right.minor;
  if (left.patch !== right.patch) return left.patch - right.patch;
  const leftPre = left.prerelease;
  const rightPre = right.prerelease;
  if (leftPre.length === 0 && rightPre.length === 0) return 0;
  if (leftPre.length === 0) return 1;
  if (rightPre.length === 0) return -1;
  const limit = Math.min(leftPre.length, rightPre.length);
  for (let index = 0; index < limit; index += 1) {
    const a = leftPre[index]!;
    const b = rightPre[index]!;
    if (a === b) continue;
    const aNum = typeof a === "number";
    const bNum = typeof b === "number";
    if (aNum && bNum) return a - b;
    if (aNum) return -1;
    if (bNum) return 1;
    return a < b ? -1 : 1;
  }
  return leftPre.length - rightPre.length;
}

type ComparatorOp = ">=" | "<=" | ">" | "<" | "=";

interface Comparator {
  readonly op: ComparatorOp;
  readonly target: ParsedSemver;
}

function expandToken(token: string): readonly Comparator[] | undefined {
  if (token.startsWith("^")) {
    const target = parseSemver(token.slice(1));
    if (!target) return undefined;
    const upper: ParsedSemver = target.major > 0
      ? { major: target.major + 1, minor: 0, patch: 0, prerelease: [] }
      : target.minor > 0
        ? { major: 0, minor: target.minor + 1, patch: 0, prerelease: [] }
        : { major: 0, minor: 0, patch: target.patch + 1, prerelease: [] };
    return [{ op: ">=", target }, { op: "<", target: upper }];
  }
  if (token.startsWith("~")) {
    const target = parseSemver(token.slice(1));
    if (!target) return undefined;
    return [
      { op: ">=", target },
      { op: "<", target: { major: target.major, minor: target.minor + 1, patch: 0, prerelease: [] } },
    ];
  }
  const match = /^(>=|<=|>|<|=)?(.+)$/u.exec(token);
  if (!match) return undefined;
  const op = (match[1] ?? "=") as ComparatorOp;
  const target = parseSemver(match[2]!);
  if (!target) return undefined;
  return [{ op, target }];
}

function matchesComparatorSet(candidate: ParsedSemver, setText: string): boolean {
  const tokens = setText.trim().split(/\s+/u).filter(Boolean);
  if (tokens.length === 0) return false;
  const comparators: Comparator[] = [];
  for (const token of tokens) {
    const expanded = expandToken(token);
    if (!expanded) return false;
    comparators.push(...expanded);
  }
  const allowPrerelease = comparators.some(item => item.target.prerelease.length > 0);
  if (candidate.prerelease.length > 0 && !allowPrerelease) return false;
  for (const { op, target } of comparators) {
    // `< X.Y.Z` without a prerelease tag excludes `X.Y.Z-*` prereleases of the next incompatible line.
    if (
      op === "<"
      && target.prerelease.length === 0
      && candidate.prerelease.length > 0
      && candidate.major === target.major
      && candidate.minor === target.minor
      && candidate.patch === target.patch
    ) {
      return false;
    }
    const diff = compareSemver(candidate, target);
    if (op === ">=" && diff < 0) return false;
    if (op === "<=" && diff > 0) return false;
    if (op === ">" && diff <= 0) return false;
    if (op === "<" && diff >= 0) return false;
    if (op === "=" && diff !== 0) return false;
  }
  return true;
}

/**
 * Evaluate a SemVer string against a range expression (space-AND, `||`-OR, `>=`, `<=`, `>`, `<`, `=`, `^`, `~`).
 * Prereleases are accepted when an AND-set includes a prerelease bound (e.g. `>=0.2.0-0 <0.3.0`),
 * while `< 0.3.0` still rejects `0.3.0-alpha.1` so next-minor breaking prereleases stay blocked.
 */
export function satisfiesVersionRange(version: string, range: string): boolean {
  const trimmedRange = range.trim();
  if (!trimmedRange) return true;
  const candidate = parseSemver(version);
  if (!candidate) return false;
  return trimmedRange.split("||").some(part => matchesComparatorSet(candidate, part));
}
