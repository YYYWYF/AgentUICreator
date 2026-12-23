import { execFile } from "node:child_process";
import path from "node:path";
import { z } from "zod";
import { pythonProbeEnv } from "./python-environment.js";

export const backendName = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u);
const text = z.string().min(1).regex(/^[^\u0000-\u001f\u007f-\u009f]+$/u);
const strings = z.array(text);
const digest = z.string().regex(/^[a-f0-9]{64}$/iu).transform(value => value.toLowerCase());
const envKeys = z.array(z.object({ name: text, required: z.boolean() }));
const manifest = z.object({
  schema_version: z.literal(1), name: backendName, version: text, assets: strings,
  title: z.string().nullish(), description: z.string().nullish(), env: envKeys.optional(),
  dependencies: strings.optional(), requires: z.record(z.string(), z.string()).optional(),
});
const checks = z.object({
  dependencies: z.array(z.object({ requirement: text, ok: z.boolean() })),
  undeclared_modules: strings, core: z.object({ ok: z.boolean().nullable(), message: z.string() }),
});
const archive = z.object({ ok: z.literal(true), source: text, archive_sha256: digest, warnings: strings });
// An inner batch result has the same proof of installation as a single Agent receipt.
const installed = archive.extend({
  ...checks.partial().shape, name: backendName, version: text, target: text, backup: text.nullish(),
  env: z.object({ missing: envKeys, empty: envKeys, written: strings }).optional(),
  results: z.never().optional(), failures: z.never().optional(),
  scope: text.optional(), status: z.literal("installed").optional(),
});
const failure = z.object({ scope: text, code: text, message: z.string(), exit_code: z.number().int() });
const schemas = {
  pack: z.object({ ok: z.literal(true), archive: text, sha256: digest, manifest, files: strings.min(1), warnings: strings }),
  inspect: archive.extend({
    ...checks.shape, manifest, file_count: z.number().int().nonnegative(), uncompressed_size: z.number().int().nonnegative(),
  }),
  list: z.object({ ok: z.literal(true), plugins: z.array(z.object({
    name: text, dir_name: text, version: z.string().nullable(), title: z.string().nullable(),
    scope: text, path: text, valid: z.boolean(), error: z.string().nullable(), assets: strings, shadowed_by: strings,
  })) }),
  install: installed.extend({ scope: z.literal("project").optional() }),
  installAgent: installed,
  installAll: z.object({
    ok: z.boolean(), source: text, name: backendName, version: text, archive_sha256: digest.optional(),
    results: z.array(installed), failures: z.array(failure),
  }),
};
export type PluginCommand = keyof typeof schemas;
export type PluginResponse<K extends PluginCommand> = z.infer<(typeof schemas)[K]>;

export interface ProcessResult {
  code: number | null;
  stdout: string;
  stderr: string;
  signal?: NodeJS.Signals | null;
  startError?: string;
  timedOut?: boolean;
  cancelled?: boolean;
  failure?: string;
}

/** Wait for process termination even on cancellation, before releasing the project lock. */
export function executePython(
  python: string, args: string[], cwd: string, signal: AbortSignal,
  timeout = args[3] === "install" ? 120_000 : 30_000,
): Promise<ProcessResult> {
  signal.throwIfAborted();
  return new Promise(resolve => {
    let timedOut = false;
    const child = execFile(python, args, {
      cwd, shell: false, windowsHide: true, killSignal: "SIGKILL", encoding: "utf8", maxBuffer: 32 * 1024 * 1024,
      env: { ...pythonProbeEnv(), PYTHONSAFEPATH: "1", PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1" },
    }, (error, stdout, stderr) => {
      clearTimeout(timer);
      signal.removeEventListener("abort", kill);
      const failure = typeof error?.code === "string" ? error.code : undefined;
      resolve({
        code: error ? typeof error.code === "number" ? error.code : null : 0,
        stdout, stderr, signal: error?.signal ?? null, timedOut, cancelled: signal.aborted,
        ...(failure && (child.pid === undefined ? { startError: failure } : { failure })),
      });
    });
    const kill = () => child.kill("SIGKILL");
    const timer = setTimeout(() => { timedOut = true; kill(); }, timeout);
    signal.addEventListener("abort", kill, { once: true });
  });
}

export function sameAbsolutePath(actual: string, expected: string, paths = path) {
  return paths.isAbsolute(actual) && paths.isAbsolute(expected) && paths.relative(actual, expected) === "";
}

/** Keep diagnostic lines printable. Do not forward tracebacks, credentials or full response bodies. */
export function diagnostic(value: string) {
  const line = value.split(/\r?\n/u, 1)[0]!.replace(/[\u0000-\u001f\u007f-\u009f]/gu, " ");
  return /authorization|bearer|password|secret|token|api[_-]?key|:\/\/|(?:^|[^<>!~=])=(?!=)/iu.test(line) ? "[…]" : line.slice(0, 500);
}

const partial = z.object({
  ok: z.literal(false),
  results: z.array(z.object({ target: text, name: text, version: text })),
  failures: z.array(failure),
});

export class PluginProcessError extends Error {
  constructor(readonly unknownOutcome: boolean, readonly reason: string, readonly detail: string, readonly batch?: z.infer<typeof partial>) {
    super(unknownOutcome ? "BUSINESS_PLUGIN_BACKEND_UNKNOWN" : "BUSINESS_PLUGIN_BACKEND_FAILED");
  }
}

/** Only an explicit preflight rejection or a failed launch rules out an attempted write. */
export function parsePluginResponse<K extends PluginCommand>(command: K, result: ProcessResult): PluginResponse<K> {
  const { code, stdout, stderr, startError } = result;
  const interrupted = result.timedOut ? "timeout" : result.cancelled ? "cancelled" : result.signal ?? result.failure;
  const context = [command.startsWith("install") ? "install" : command, "exit=" + String(code), startError, interrupted].filter(Boolean).join(" ");
  const uncertain = command.startsWith("install") && !startError;
  if (stdout.trim()) {
    let value: unknown;
    try { value = JSON.parse(stdout); }
    catch { throw new PluginProcessError(uncertain, "bad_json", context); }
    const parsed = schemas[command].safeParse(value);
    if (!interrupted && !startError && parsed.success) {
      if (command === "installAll" && "failures" in parsed.data && parsed.data.failures) {
        const complete = parsed.data.failures.length === 0;
        if (parsed.data.ok === complete && code === (complete ? 0 : 1)) return parsed.data as PluginResponse<K>;
      } else if (code === 0) return parsed.data as PluginResponse<K>;
    }
    const batch = partial.safeParse(value);
    throw new PluginProcessError(uncertain, code === 0 && !parsed.success ? "bad_json" : "cli_failed", context, batch.data);
  }
  const match = /^([a-z][a-z0-9_]*):[ \t]*(.*)/u.exec(stderr.trim());
  const rejected = code === 2 && !interrupted && !!match;
  const reason = startError ? "start_failed" : match?.[1] ?? "cli_failed";
  throw new PluginProcessError(uncertain && !rejected, reason,
    [context, diagnostic(match?.[2] ?? stderr)].filter(Boolean).join(" "));
}

/** For a private-scope retry, require the original scope, an explicit failure and independent proof of absence. */
export function verifiedRetryScopes(
  requested: readonly { scope: string; target: string }[], batch: NonNullable<PluginProcessError["batch"]>,
  verifiedAbsent: ReadonlySet<string>,
): string[] {
  const failures = new Set(batch.failures.map(item => item.scope));
  return requested.filter(({ scope, target }) => failures.has(scope) && verifiedAbsent.has(scope)
    && !batch.results.some(item => sameAbsolutePath(item.target, target))).map(item => item.scope);
}
