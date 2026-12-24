import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { gt, valid } from "semver";
import { parseScaffoldArgs } from "./cli-arguments.js";
import { enUS } from "../ui/i18n/en-US.js";
import { zhCN } from "../ui/i18n/zh-CN.js";
import { createScaffoldPrompter, type ScaffoldPrompter } from "./prompts.js";
import {
  backendScaffoldTool,
  formatPipUpgradeCommand,
  probeBackendPackage,
  type BackendPackageProbe,
} from "./backend-environment.js";
import { shellCommandLines } from "./command-hints.js";
import { probeBackendLatestVersion, type BackendLatestProbe } from "./backend-latest.js";
import { inspectPythonEnvironment, type PythonEnvironment, type PythonInstallation } from "./python-environment.js";

const execute = promisify(execFile);

function format(template: string, ...values: string[]) {
  return template.replace(/\{(\d+)\}/gu, (match, index: string) => values[Number(index)] ?? match);
}

function errorOutput(error: unknown): string {
  const failure = error as { stdout?: string; stderr?: string };
  return [failure.stdout, failure.stderr]
    .filter((value): value is string => typeof value === "string" && value.trim().length > 0)
    .join("\n")
    .trim();
}

export type BackendUpgradeRunner = (python: PythonInstallation, packageName: string) => Promise<void>;

/** Explicit, user-invoked upgrade of the backend scaffolding package in the
 * interpreter that `za38 create` would use. Never creates or removes virtual
 * environments. pip resolves the package dependencies. */
export const runPipUpgrade: BackendUpgradeRunner = async (python, packageName) => {
  await execute(python.executable, ["-m", "pip", "install", "--upgrade", packageName], {
    encoding: "utf8",
    windowsHide: true,
    timeout: 180_000,
    maxBuffer: 1_048_576,
    env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1" },
  });
};

export interface BackendUpgradeDependencies {
  inspectPython?: () => Promise<PythonEnvironment>;
  probePackage?: BackendPackageProbe;
  probeLatest?: BackendLatestProbe;
  runUpgrade?: BackendUpgradeRunner;
  prompter?: ScaffoldPrompter;
}

export async function runBackendUpgradeCLI(args: string[], dependencies: BackendUpgradeDependencies = {}) {
  const { values, positionals } = parseUpgradeArgs(args);
  const messages = values.locale === "en-US" ? enUS.scaffold : zhCN.scaffold;
  const output = (value: string) => process.stdout.write(value + "\n");
  if (values.locale !== undefined && values.locale !== "en-US" && values.locale !== "zh-CN") throw new Error(messages.invalidLocale);
  if (values.python !== undefined && !values.python.trim()) throw new Error(messages.invalidPython);
  const subcommand = positionals[0];
  if (values.help || subcommand === undefined) { output(messages.backendUpgradeHelp); return; }
  if (subcommand !== "upgrade" || positionals.length > 1) throw new Error(format(messages.backendUnknownSubcommand, subcommand));

  const abort = new AbortController();
  const stop = () => abort.abort();
  const ownPrompter = dependencies.prompter
    ? undefined
    : createScaffoldPrompter({ signal: abort.signal, messages, cancelMessage: messages.backendUpgradeCancelled });
  const prompter = dependencies.prompter ?? ownPrompter!;

  try {
    if (prompter.isInteractive) prompter.intro(messages.backendUpgradeIntro);
    const checkSpinner = prompter.isInteractive ? prompter.spinner(messages.backendUpgradeChecking) : undefined;

    const explicitPython = values.python?.trim() || process.env.ZA38_PYTHON?.trim();
    const inspectPython = dependencies.inspectPython
      ?? (() => inspectPythonEnvironment(process.platform, undefined, explicitPython ? { explicitPython } : {}));
    const python = await inspectPython();
    if (python.status !== "ready") {
      checkSpinner?.error(messages.backendUpgradeCheckFailed);
      if (explicitPython) throw new Error(format(messages.pythonOverrideFailed, explicitPython));
      if (python.status === "missing") throw new Error(messages.pythonMissing);
      throw new Error(format(messages.pythonOutdated, python.installation.version.join("."), python.installation.executable));
    }
    const packageName = backendScaffoldTool.packageName;
    if (!packageName) {
      checkSpinner?.error(messages.backendUpgradeCheckFailed);
      throw new Error(messages.backendPackageUnconfigured);
    }

    const probePackage = dependencies.probePackage ?? probeBackendPackage;
    const installed = await probePackage(python.installation, packageName);
    const current = installed.status === "ready" ? installed.version : undefined;
    const latest = await (dependencies.probeLatest ?? probeBackendLatestVersion)(python.installation, packageName);
    const command = formatPipUpgradeCommand(python.installation.executable, packageName);
    const commandHints = shellCommandLines(command, {
      single: messages.backendUpgradeCommand,
      alternatives: messages.backendUpgradeCommandAlternatives,
      cmd: messages.shellCommandCmd,
      powerShell: messages.shellCommandPowerShell,
    });
    checkSpinner?.stop(messages.backendUpgradeChecked);

    const infoLines = [
      format(messages.backendUpgradeInterpreter, python.installation.executable),
      format(messages.backendUpgradeCurrent, current ?? (installed.status === "missing" ? messages.backendUpgradeNotInstalled : messages.backendUpgradeUnknown)),
      format(messages.backendUpgradeLatest, latest ?? messages.backendUpgradeUnknown),
    ];
    if (prompter.isInteractive) {
      prompter.note([infoLines.join("\n"), commandHints.join("\n")].join("\n\n"), messages.backendUpgradeInfoTitle);
    } else {
      for (const line of infoLines) output(line);
      for (const line of commandHints) output(line);
    }

    if (!latest) {
      if (prompter.isInteractive) {
        prompter.warn(messages.backendUpgradeLatestUnavailable);
        prompter.outro(messages.backendUpgradeOutro);
      } else output(messages.backendUpgradeLatestUnavailable);
      return;
    }
    if (current && valid(current) && !gt(latest, current)) {
      const msg = format(messages.backendUpgradeAlreadyLatest, current);
      if (prompter.isInteractive) {
        prompter.success(msg);
        prompter.outro(messages.backendUpgradeOutro);
      } else output(msg);
      return;
    }
    if (values["dry-run"]) {
      if (prompter.isInteractive) {
        prompter.info(messages.backendUpgradeDryRun);
        prompter.outro(messages.backendUpgradeOutro);
      } else output(messages.backendUpgradeDryRun);
      return;
    }
    if (!values.yes) {
      if (!dependencies.prompter && !process.stdin.isTTY) throw new Error(messages.backendUpgradeNeedsYes);
      process.once("SIGINT", stop);
      let confirmed: boolean;
      try {
        confirmed = await prompter.confirm({
          message: messages.backendUpgradeConfirm,
          initialValue: true,
        });
      } finally {
        process.off("SIGINT", stop);
      }
      if (!confirmed) {
        if (prompter.isInteractive) prompter.info(messages.backendUpgradeCancelled);
        else output(messages.backendUpgradeCancelled);
        return;
      }
    }

    const runSpinner = prompter.isInteractive ? prompter.spinner(messages.backendUpgradeRunning) : undefined;
    try {
      await (dependencies.runUpgrade ?? runPipUpgrade)(python.installation, packageName);
    } catch (error) {
      runSpinner?.error(messages.backendUpgradeRunFailed);
      const text = errorOutput(error);
      if (/No module named pip/iu.test(text)) {
        throw new Error(format(messages.backendUpgradePipMissing, `uv pip install --python "${python.installation.executable}" --upgrade ${packageName}`));
      }
      throw new Error(format(messages.backendUpgradeFailed, text || messages.backendCreateFailedUnknown));
    }
    const updated = await probePackage(python.installation, packageName);
    if (updated.status !== "ready" || !valid(updated.version) || gt(latest, updated.version)) {
      runSpinner?.error(messages.backendUpgradeRunFailed);
      throw new Error(format(messages.backendUpgradeUnconfirmed, latest, updated.status === "ready" ? updated.version : messages.backendUpgradeUnknown));
    }
    const succeeded = format(messages.backendUpgradeSucceeded, updated.version);
    if (prompter.isInteractive) {
      runSpinner?.stop(succeeded);
      prompter.outro(messages.backendUpgradeOutro);
    } else {
      output(succeeded);
    }
  } finally {
    ownPrompter?.close();
  }
}

function parseUpgradeArgs(args: string[]) {
  return parseScaffoldArgs({
    args,
    allowPositionals: true,
    strict: true,
    options: {
      yes: { type: "boolean", short: "y" },
      "dry-run": { type: "boolean" },
      python: { type: "string" },
      locale: { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
}
