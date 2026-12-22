import type { ShellCommandVariants } from "./backend-environment.js";

export interface ShellCommandLabels {
  /** Single-line label with `{0}`; used when one form runs in every shell. */
  readonly single: string;
  /** Intro line for the two-form block; the following lines are indented. */
  readonly alternatives: string;
  /** Shell name prefix with `{0}`, for example `cmd: {0}`. */
  readonly cmd: string;
  readonly powerShell: string;
}

/** Messages carry a single `{0}`; the callback keeps `$` sequences in paths literal. */
export function fillCommand(template: string, value: string): string {
  return template.replace(/\{0\}/gu, () => value);
}

/** One line when both shells run the same command, otherwise a header plus one
 * indented line per terminal so the two are read as alternatives. */
export function shellCommandLines(variants: ShellCommandVariants, labels: ShellCommandLabels): string[] {
  if (variants.kind === "unix") return [fillCommand(labels.single, variants.command)];
  if (variants.cmd === variants.powershell) return [fillCommand(labels.single, variants.cmd)];
  return [
    labels.alternatives,
    `  ${fillCommand(labels.cmd, variants.cmd)}`,
    `  ${fillCommand(labels.powerShell, variants.powershell)}`,
  ];
}
