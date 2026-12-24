import path from "node:path";
import { parseArgs } from "node:util";
import { gt, valid } from "semver";
import { AGENT_UI_MODES, type AgentUIMode } from "@za38.03/agent-ui-creator/bootstrap";
import { enUS } from "../ui/i18n/en-US.js";
import { zhCN } from "../ui/i18n/zh-CN.js";
import { createWorkspace } from "./create-workspace.js";
import { createScaffoldPrompter, type ScaffoldPrompter } from "./prompts.js";
import { pythonInstallCommands, type PythonInstallation } from "./python-environment.js";
import { BackendConfigError, readBackendAgentNames, selectBackendAgent } from "./backend-config.js";
import { formatBackendCreateCommand, formatBackendInstallCommand, formatPipUpgradeCommand, inspectBackendEnvironment, MIN_BACKEND_CLI_VERSION, type ShellCommandVariants } from "./backend-environment.js";
import { shellCommandLines, type ShellCommandLabels } from "./command-hints.js";
import { probeBackendLatestVersion, type BackendLatestProbe } from "./backend-latest.js";
import { BackendInitializationError, createBackendScaffoldAdapter, DEFAULT_BACKEND_ORIGIN } from "./backend-initializer.js";
import { createBackendGenerateAdapter, type BackendSpecInput } from "./backend-generator.js";
import { installBackendDependencies, installFrontendDependencies, type DependencyInstallStatus } from "./dependency-install.js";

function format(template: string, ...values: string[]) {
  return template.replace(/\{(\d+)\}/gu, (match, index: string) => values[Number(index)] ?? match);
}

function backendConfigMessage(messages: typeof zhCN.scaffold, error: BackendConfigError): string {
  switch (error.code) {
    case "ZA38_BACKEND_CONFIG_READ_FAILED": return messages.backendConfigReadFailed;
    case "ZA38_BACKEND_CONFIG_INVALID": return messages.backendConfigInvalid;
    case "ZA38_BACKEND_CONFIG_MULTIPLE_AGENTS": return messages.backendConfigMultipleAgents;
    case "ZA38_BACKEND_SPEC_READ_FAILED": return messages.backendSpecReadFailed;
    case "ZA38_BACKEND_SPEC_INVALID": return messages.backendSpecInvalid;
    case "ZA38_BACKEND_AGENT_REQUIRED": return format(messages.backendAgentRequired, (error.details.agents ?? []).join(", "));
    case "ZA38_BACKEND_AGENT_NOT_FOUND": return format(messages.backendAgentNotFound, error.details.requested ?? "", (error.details.agents ?? []).join(", "));
  }
}

const templateChoices: Readonly<Record<string, AgentUIMode>> = { "1": "assistant", "2": "embedded", "3": "platform" };

export interface CreateCLIDependencies {
  probeLatest?: BackendLatestProbe;
  prompter?: ScaffoldPrompter;
}

export async function runCreateCLI(args: string[], dependencies: CreateCLIDependencies = {}) {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, strict: true, options: {
    template: { type: "string" }, frontend: { type: "string" }, backend: { type: "boolean" },
    "backend-config": { type: "string" }, "backend-spec": { type: "string" }, "backend-agent": { type: "string" },
    "backend-port": { type: "string" }, python: { type: "string" }, yes: { type: "boolean", short: "y" },
    "no-install": { type: "boolean" },
    "allow-plaintext-secrets": { type: "boolean" },
    locale: { type: "string" }, help: { type: "boolean", short: "h" },
  } });
  const messages = values.locale === "en-US" ? enUS.scaffold : zhCN.scaffold;
  const output = (value: string) => process.stdout.write(value + "\n");
  const printCommand = (labels: ShellCommandLabels, variants: ShellCommandVariants | null) => {
    const lines = variants ? shellCommandLines(variants, labels) : [format(labels.single, messages.backendValuePending)];
    for (const line of lines) output(line);
  };
  if (values.help) { output(messages.help); return; }
  if (values.locale !== undefined && values.locale !== "en-US" && values.locale !== "zh-CN") throw new Error(messages.invalidLocale);
  if (values.python !== undefined && !values.python.trim()) throw new Error(messages.invalidPython);
  if (positionals.length > 1) throw new Error(messages.invalidDirectory);
  let frontend: "agent-ui" | "none" = values.frontend === "none" ? "none" : "agent-ui";
  let backend = values.backend === true || values["backend-spec"] !== undefined;
  if (values.frontend !== undefined && values.frontend !== "agent-ui" && values.frontend !== "none") throw new Error(messages.invalidFrontend);
  if (values["backend-config"] !== undefined && !values["backend-config"].trim()) throw new Error(messages.backendConfigReadFailed);
  if (values["backend-agent"] !== undefined && values["backend-spec"] === undefined) throw new Error(messages.backendAgentRequiresSpec);
  if (values["backend-spec"] !== undefined && values["backend-config"] !== undefined) throw new Error(messages.backendSpecConflict);
  if (values["backend-config"] !== undefined && values.backend === true) throw new Error(messages.backendConfigConflict);
  if (values["allow-plaintext-secrets"] === true && values["backend-spec"] === undefined) throw new Error(messages.allowPlaintextRequiresSpec);
  let backendOrigin: string | undefined;
  if (values["backend-port"] !== undefined) {
    const port = Number(values["backend-port"]);
    if (!/^\d+$/u.test(values["backend-port"]) || !Number.isSafeInteger(port) || port < 1 || port > 65535) throw new Error(messages.invalidBackendPort);
    backendOrigin = `http://127.0.0.1:${port}`;
  }
  const installDependencies = values["no-install"] !== true;
  let directory = positionals[0];
  let selected = values.template;
  const connectExistingBackend = values["backend-config"] !== undefined;
  const chooseContent = !connectExistingBackend && values.frontend === undefined && values.backend === undefined && values["backend-spec"] === undefined;
  if ((dependencies.prompter || process.stdin.isTTY) && !values.yes && (!directory || chooseContent || (frontend !== "none" && !selected))) {
    const abort = new AbortController();
    const stop = () => abort.abort();
    process.once("SIGINT", stop);
    const ownPrompter = dependencies.prompter
      ? undefined
      : createScaffoldPrompter({ signal: abort.signal, messages });
    const prompter = dependencies.prompter ?? ownPrompter!;
    try {
      directory ??= await prompter.text({
        message: messages.directoryPrompt.replace(/[：:]\s*$/u, ""),
        fallbackPrompt: messages.directoryPrompt,
      });
      if (chooseContent) {
        const content = await prompter.select<"1" | "2" | "3">({
          message: messages.contentPromptSelect,
          options: [
            { value: "1", label: messages.contentFrontendOnly },
            { value: "2", label: messages.contentBackendOnly },
            { value: "3", label: messages.contentBoth },
          ],
          initialValue: "1",
          fallbackPrompt: messages.contentPrompt,
          fallbackDefault: "1",
          parseFallback(answer) {
            if (answer === "1" || answer === "2" || answer === "3") return answer;
            throw new Error(messages.invalidContent);
          },
        });
        frontend = content === "2" ? "none" : "agent-ui";
        backend = content !== "1";
      }
      if (frontend !== "none" && !selected) {
        selected = await prompter.select<AgentUIMode>({
          message: messages.templatePromptSelect,
          options: [
            { value: "assistant", label: messages.templateAssistant, hint: "assistant" },
            { value: "embedded", label: messages.templateEmbedded, hint: "embedded" },
            { value: "platform", label: messages.templatePlatform, hint: "platform" },
          ],
          initialValue: "platform",
          fallbackPrompt: messages.templatePrompt,
          fallbackDefault: "3",
          parseFallback(answer) {
            const mapped = templateChoices[answer] ?? answer;
            if (AGENT_UI_MODES.some(mode => mode === mapped)) return mapped as AgentUIMode;
            throw new Error(messages.invalidTemplateChoice);
          },
        });
      }
    } finally { process.off("SIGINT", stop); ownPrompter?.close(); }
  }
  if (connectExistingBackend && backend) throw new Error(messages.backendConfigConflict);
  if (!directory?.trim()) throw new Error(messages.invalidDirectory);
  if (frontend === "none" && !backend) throw new Error(messages.noTemplate);
  selected ??= "platform";
  if (!AGENT_UI_MODES.some(mode => mode === selected)) throw new Error(messages.invalidTemplate);
  const template = selected as AgentUIMode;
  const locale: "en-US" | "zh-CN" = values.locale === "en-US" ? "en-US" : "zh-CN";
  if (backendOrigin && !backend && !values["backend-config"]) throw new Error(messages.backendPortRequiresBackend);

  let backendSpec: BackendSpecInput | undefined;
  if (values["backend-spec"] !== undefined) {
    const specPath = path.resolve(values["backend-spec"]);
    try {
      backendSpec = {
        specPath,
        agent: selectBackendAgent(await readBackendAgentNames(specPath), values["backend-agent"]),
        ...(values["allow-plaintext-secrets"] === true ? { allowPlaintextSecrets: true } : {}),
      };
    } catch (error) {
      if (error instanceof BackendConfigError) throw new Error(backendConfigMessage(messages, error));
      throw error;
    }
  }

  // Backend preparation must finish before writing any part of the project.
  // A frontend-only request does not inspect Python or the backend package.
  let backendPython: PythonInstallation | undefined;
  if (backend) {
    output(messages.checkingEnvironment);
    const explicitPython = values.python?.trim() || process.env.ZA38_PYTHON?.trim();
    const environment = await inspectBackendEnvironment(undefined, explicitPython ? { explicitPython } : {});
    const python = environment.python;
    if (python.status === "ready") output(format(messages.pythonReady, python.installation.version.join("."), python.installation.executable));
    else {
      output(python.status === "missing" ? messages.pythonMissing : format(messages.pythonOutdated, python.installation.version.join("."), python.installation.executable));
      if (explicitPython) output(format(messages.pythonOverrideFailed, explicitPython));
      else {
        output(messages.pythonInstall);
        for (const command of pythonInstallCommands()) output(`  ${command}`);
      }
    }
    const executable = python.status === "ready" ? python.installation.executable : undefined;
    output(format(messages.backendPackageName, environment.tool.packageName ?? messages.backendValuePending));
    const packageCopy = {
      ready: format(messages.backendPackageReady, environment.packageVersion ?? messages.backendValuePending),
      outdated: format(messages.backendPackageOutdated, environment.packageVersion ?? messages.backendValuePending, MIN_BACKEND_CLI_VERSION),
      missing: format(messages.backendPackageMissing, executable ?? messages.backendValuePending),
      unavailable: format(messages.backendPackageUnavailable, executable ?? messages.backendValuePending),
      unconfigured: messages.backendPackageUnconfigured,
      skipped: messages.backendPackageSkipped,
    };
    output(packageCopy[environment.packageStatus]);
    if (executable && environment.packageStatus === "outdated") {
      printCommand(
        {
          single: messages.backendUpgradeCommand,
          alternatives: messages.backendUpgradeCommandAlternatives,
          cmd: messages.shellCommandCmd,
          powerShell: messages.shellCommandPowerShell,
        },
        formatBackendInstallCommand(executable, environment.tool.upgradeCommand ?? environment.tool.installCommand),
      );
    } else if (executable && environment.packageStatus === "missing") {
      printCommand(
        {
          single: messages.backendInstallCommand,
          alternatives: messages.backendInstallCommandAlternatives,
          cmd: messages.shellCommandCmd,
          powerShell: messages.shellCommandPowerShell,
        },
        formatBackendInstallCommand(executable, environment.tool.installCommand),
      );
    } else if (environment.packageStatus === "unconfigured") {
      output(format(messages.backendInstallCommand, messages.backendValuePending));
    }
    // Advisory only: a newer release never blocks creation, and a failed or
    // offline lookup only skips the notice.
    const packageName = environment.tool.packageName;
    if (environment.packageStatus === "ready" && packageName && python.status === "ready" && environment.packageVersion) {
      const latest = await (dependencies.probeLatest ?? probeBackendLatestVersion)(python.installation, packageName);
      if (latest && valid(environment.packageVersion) && gt(latest, environment.packageVersion)) {
        output(format(messages.backendUpdateAvailable, latest, environment.packageVersion));
        output(messages.backendUpgradeHint);
        printCommand(
          {
            single: messages.backendUpgradeCommand,
            alternatives: messages.backendUpgradeCommandAlternatives,
            cmd: messages.shellCommandCmd,
            powerShell: messages.shellCommandPowerShell,
          },
          formatPipUpgradeCommand(python.installation.executable, packageName),
        );
      }
    }
    if (backendSpec) {
      output(format(messages.backendGenerateCommand, backendSpec.specPath) + (backendSpec.allowPlaintextSecrets ? " --allow-plaintext-secrets" : ""));
    } else if (executable) {
      printCommand(
        {
          single: messages.backendCreateCommand,
          alternatives: messages.backendCreateCommandAlternatives,
          cmd: messages.shellCommandCmd,
          powerShell: messages.shellCommandPowerShell,
        },
        formatBackendCreateCommand(executable, environment.tool.createCommand),
      );
    } else {
      output(format(messages.backendCreateCommand, messages.backendValuePending));
    }
    if (!environment.ready || python.status !== "ready") throw new Error(messages.backendPreparationIncomplete);
    backendPython = python.installation;
  }

  const projectRoot = path.resolve(directory);
  output(format(messages.creating, projectRoot));
  let result: Awaited<ReturnType<typeof createWorkspace>>;
  try {
    result = await createWorkspace({
      projectRoot, frontend, template, locale,
      readme: layout => {
        if (!layout.frontend) return messages.backendReadme;
        const directory = layout.frontend.directory;
        const connectionPath = directory === "." ? "src/backend-connection.json" : `${directory}/src/backend-connection.json`;
        return format(messages.readme, template, directory, connectionPath);
      },
      ...(values["backend-config"] ? { backendConfigPath: path.resolve(values["backend-config"]) } : {}),
      ...(backendOrigin ? { backendOrigin } : {}),
    }, backendPython
      ? {
          backend: backendSpec
            ? createBackendGenerateAdapter(backendPython, backendSpec, backendOrigin ?? DEFAULT_BACKEND_ORIGIN)
            : createBackendScaffoldAdapter(backendPython, backendOrigin ?? DEFAULT_BACKEND_ORIGIN),
        }
      : {});
  } catch (error) {
    if (error instanceof BackendInitializationError) {
      throw new Error(format(messages.backendCreateFailed, error.output || messages.backendCreateFailedUnknown));
    }
    if (error instanceof BackendConfigError) throw new Error(backendConfigMessage(messages, error));
    if (error && typeof error === "object" && "code" in error && error.code === "EEXIST") throw new Error(format(messages.directoryExists, projectRoot));
    throw new Error(format(messages.createFailed, projectRoot, error instanceof Error ? error.message : String(error)));
  }
  output(format(messages.created, result.projectRoot));
  if (result.frontend && (values["backend-config"] || result.backend)) output(format(messages.chatEndpoint, result.chatEndpoint));
  if (installDependencies) {
    let incomplete = false;
    const report = (status: DependencyInstallStatus, missing: string, failed: string) => {
      if (status === "cancelled") throw new Error(messages.installCancelled);
      if (status === "installed") return false;
      output(status === "missing" ? missing : failed);
      return true;
    };
    if (result.backend && backendPython) {
      output(messages.installBackend);
      const [major, minor] = backendPython.version;
      incomplete = report(
        await installBackendDependencies(result.backend.projectRoot, `${major}.${minor}`),
        format(messages.installBackendMissing, result.backend.projectRoot),
        format(messages.installBackendFailed, result.backend.projectRoot),
      ) || incomplete;
    }
    if (result.frontend) {
      output(messages.installFrontend);
      incomplete = report(
        await installFrontendDependencies(result.frontend.projectRoot),
        format(messages.installFrontendMissing, result.frontend.projectRoot),
        format(messages.installFrontendFailed, result.frontend.projectRoot),
      ) || incomplete;
    }
    if (incomplete) throw new Error(messages.installIncomplete);
  } else output(messages.installSkipped);
  if (result.frontend) {
    output(format(messages.runFrom, result.frontend.projectRoot));
    output(messages.nextStepsFrontend);
    output(messages.nextStepsCreator);
  }
  if (result.backend) output(format(messages.nextStepsBackend, result.backend.projectRoot));
}
