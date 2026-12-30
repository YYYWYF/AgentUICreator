import { lstatSync } from "node:fs";
import path from "node:path";
import { gt, valid } from "semver";
import { AGENT_UI_MODES, type AgentUIMode } from "@za38.03/agent-ui-creator/bootstrap";
import { parseScaffoldArgs } from "./cli-arguments.js";
import { enUS } from "../ui/i18n/en-US.js";
import { zhCN } from "../ui/i18n/zh-CN.js";
import { invalidWindowsName, parentDirectoryIssue } from "./path-input.js";
import { accountOptions, accountPreference, askAccount } from "./plugin-add.js";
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

function formatCdTarget(targetPath: string): string {
  const relative = path.relative(process.cwd(), targetPath);
  const display = relative && !relative.startsWith("..") && !path.isAbsolute(relative)
    ? relative
    : targetPath;
  return /\s/u.test(display) ? `"${display}"` : display;
}

const templateChoices: Readonly<Record<string, AgentUIMode>> = { "1": "assistant", "2": "embedded", "3": "platform" };

export interface CreateCLIDependencies {
  inspectEnvironment?: (explicitPython?: string) => ReturnType<typeof inspectBackendEnvironment>;
  probeLatest?: BackendLatestProbe;
  prompter?: ScaffoldPrompter;
}

export async function runCreateCLI(args: string[], dependencies: CreateCLIDependencies = {}) {
  const { values, positionals } = parseScaffoldArgs({ args, allowPositionals: true, strict: true, options: {
    template: { type: "string" }, frontend: { type: "string" }, backend: { type: "boolean" },
    "backend-config": { type: "string" }, "backend-spec": { type: "string" }, "backend-agent": { type: "string" },
    "backend-port": { type: "string" }, python: { type: "string" }, yes: { type: "boolean", short: "y" },
    "no-install": { type: "boolean" }, auth: { type: "string" }, ...accountOptions,
    "allow-plaintext-secrets": { type: "boolean" },
    locale: { type: "string" }, help: { type: "boolean", short: "h" },
  } });
  const messages = values.locale === "en-US" ? enUS.scaffold : zhCN.scaffold;
  const output = (value: string) => process.stdout.write(value + "\n");
  const commandLines = (labels: ShellCommandLabels, variants: ShellCommandVariants | null): string[] =>
    variants ? shellCommandLines(variants, labels) : [format(labels.single, messages.backendValuePending)];
  const printCommand = (labels: ShellCommandLabels, variants: ShellCommandVariants | null) => {
    for (const line of commandLines(labels, variants)) output(line);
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
  const directoryIssue = (value: string) => {
    if (!value.trim()) return messages.directoryRequired;
    const target = path.resolve(value);
    if (process.platform === "win32" && invalidWindowsName(path.basename(target))) return messages.invalidDirectory;
    const parentIssue = parentDirectoryIssue(target, messages);
    if (parentIssue) return parentIssue;
    try {
      if (lstatSync(target, { throwIfNoEntry: false })) return format(messages.directoryExists, target);
    } catch {
      return messages.invalidDirectory;
    }
    return undefined;
  };
  let directory = positionals[0];
  if (directory !== undefined) {
    const issue = directoryIssue(directory);
    if (issue) throw new Error(issue);
  }
  let selected = values.template;
  const connectExistingBackend = values["backend-config"] !== undefined;
  const chooseContent = !connectExistingBackend && values.frontend === undefined && values.backend === undefined && values["backend-spec"] === undefined;
  const abort = new AbortController();
  const stop = () => abort.abort();
  const ownPrompter = dependencies.prompter
    ? undefined
    : createScaffoldPrompter({ signal: abort.signal, messages });
  const prompter = dependencies.prompter ?? ownPrompter!;

  try {
    if (prompter.isInteractive) prompter.intro(messages.createIntro);
    if ((dependencies.prompter || process.stdin.isTTY) && !values.yes && (!directory || chooseContent || (frontend !== "none" && !selected))) {
      process.once("SIGINT", stop);
      try {
        directory ??= await prompter.text({
          message: messages.directoryPrompt.replace(/[：:]\s*$/u, ""),
          placeholder: "my-app",
          fallbackPrompt: messages.directoryPrompt,
          validate: directoryIssue,
        });
        const issue = directoryIssue(directory);
        if (issue) throw new Error(issue);
        if (chooseContent) {
          const content = await prompter.select<"1" | "2" | "3">({
            message: messages.contentPromptSelect,
            options: [
              { value: "1", label: messages.contentFrontendOnly, hint: messages.contentFrontendOnlyHint },
              { value: "2", label: messages.contentBackendOnly, hint: messages.contentBackendOnlyHint },
              { value: "3", label: messages.contentBoth, hint: messages.contentBothHint },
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
              { value: "platform", label: messages.templatePlatform, hint: messages.templatePlatformHint },
              { value: "assistant", label: messages.templateAssistant, hint: messages.templateAssistantHint },
              { value: "embedded", label: messages.templateEmbedded, hint: messages.templateEmbeddedHint },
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
      } finally { process.off("SIGINT", stop); }
    }
    if (connectExistingBackend && backend) throw new Error(messages.backendConfigConflict);
    if (!directory?.trim()) throw new Error(messages.invalidDirectory);
    if (frontend === "none" && !backend) throw new Error(messages.noTemplate);
    selected ??= "platform";
    if (!AGENT_UI_MODES.some(mode => mode === selected)) throw new Error(messages.invalidTemplate);
    const template = selected as AgentUIMode;
    const locale: "en-US" | "zh-CN" = values.locale === "en-US" ? "en-US" : "zh-CN";
    if (backendOrigin && !backend && !values["backend-config"]) throw new Error(messages.backendPortRequiresBackend);

    const account = accountPreference(values, messages);
    if ((values.auth !== undefined && values.auth !== "yst-login") || (account !== undefined && !values.auth)) {
      throw new Error(messages.ystUsage);
    }
    const standalone = frontend === "agent-ui" && template === "platform";
    if (values.auth && !standalone) throw new Error(messages.ystStandalone);
    const askLogin = !values.yes && Boolean(dependencies.prompter || process.stdin.isTTY);
    let ystLogin: { account: boolean } | undefined;
    if (standalone && (values.auth || askLogin)) {
      process.once("SIGINT", stop);
      try {
        if (values.auth || await prompter.confirm({ message: messages.ystEnable, initialValue: false, fallbackDefault: "n" })) {
          ystLogin = { account: account ?? (!askLogin || await askAccount(prompter, messages)) };
        }
      } finally { process.off("SIGINT", stop); }
    }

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
      const envSpinner = prompter.isInteractive ? prompter.spinner(messages.checkingEnvironment) : undefined;
      if (!prompter.isInteractive) output(messages.checkingEnvironment);
      const explicitPython = values.python?.trim() || process.env.ZA38_PYTHON?.trim();
      const environment = await (dependencies.inspectEnvironment
        ? dependencies.inspectEnvironment(explicitPython)
        : inspectBackendEnvironment(undefined, explicitPython ? { explicitPython } : {}));
      const python = environment.python;
      const executable = python.status === "ready" ? python.installation.executable : undefined;
      const packageName = environment.tool.packageName;
      // Advisory only: a newer release never blocks creation, and a failed or
      // offline lookup only skips the notice.
      let latestVersion: string | undefined;
      if (environment.packageStatus === "ready" && packageName && python.status === "ready" && environment.packageVersion) {
        const latest = await (dependencies.probeLatest ?? probeBackendLatestVersion)(python.installation, packageName);
        if (latest && valid(environment.packageVersion) && gt(latest, environment.packageVersion)) {
          latestVersion = latest;
        }
      }

      const packageCopy = {
        ready: format(messages.backendPackageReady, environment.packageVersion ?? messages.backendValuePending),
        outdated: format(messages.backendPackageOutdated, environment.packageVersion ?? messages.backendValuePending, MIN_BACKEND_CLI_VERSION),
        missing: format(messages.backendPackageMissing, executable ?? messages.backendValuePending),
        unavailable: format(messages.backendPackageUnavailable, executable ?? messages.backendValuePending),
        unconfigured: messages.backendPackageUnconfigured,
        skipped: messages.backendPackageSkipped,
      };
      const upgradeLabels: ShellCommandLabels = {
        single: messages.backendUpgradeCommand,
        alternatives: messages.backendUpgradeCommandAlternatives,
        cmd: messages.shellCommandCmd,
        powerShell: messages.shellCommandPowerShell,
      };
      const installLabels: ShellCommandLabels = {
        single: messages.backendInstallCommand,
        alternatives: messages.backendInstallCommandAlternatives,
        cmd: messages.shellCommandCmd,
        powerShell: messages.shellCommandPowerShell,
      };
      const createLabels: ShellCommandLabels = {
        single: messages.backendCreateCommand,
        alternatives: messages.backendCreateCommandAlternatives,
        cmd: messages.shellCommandCmd,
        powerShell: messages.shellCommandPowerShell,
      };

      if (prompter.isInteractive) {
        if (environment.ready && python.status === "ready") envSpinner?.stop(messages.backendEnvironmentReady);
        else envSpinner?.error(messages.backendEnvironmentFailed);

        const sections: string[] = [];
        const pythonLines: string[] = [];
        if (python.status === "ready") {
          pythonLines.push(format(messages.pythonReady, python.installation.version.join("."), python.installation.executable));
        } else {
          pythonLines.push(
            python.status === "missing"
              ? messages.pythonMissing
              : format(messages.pythonOutdated, python.installation.version.join("."), python.installation.executable),
          );
          if (explicitPython) pythonLines.push(format(messages.pythonOverrideFailed, explicitPython));
          else {
            pythonLines.push(messages.pythonInstall);
            for (const command of pythonInstallCommands()) pythonLines.push(`  ${command}`);
          }
        }
        sections.push(pythonLines.join("\n"));

        const packageLines: string[] = [
          format(messages.backendPackageName, environment.tool.packageName ?? messages.backendValuePending),
          packageCopy[environment.packageStatus],
        ];
        if (executable && environment.packageStatus === "outdated") {
          packageLines.push(...commandLines(upgradeLabels, formatBackendInstallCommand(executable, environment.tool.upgradeCommand ?? environment.tool.installCommand)));
        } else if (executable && environment.packageStatus === "missing") {
          packageLines.push(...commandLines(installLabels, formatBackendInstallCommand(executable, environment.tool.installCommand)));
        } else if (environment.packageStatus === "unconfigured") {
          packageLines.push(format(messages.backendInstallCommand, messages.backendValuePending));
        }
        sections.push(packageLines.join("\n"));

        if (latestVersion && packageName && python.status === "ready" && environment.packageVersion) {
          sections.push([
            format(messages.backendUpdateAvailable, latestVersion, environment.packageVersion),
            messages.backendUpgradeHint,
            ...commandLines(upgradeLabels, formatPipUpgradeCommand(python.installation.executable, packageName)),
          ].join("\n"));
        }

        prompter.note(sections.join("\n\n"), messages.backendEnvironmentTitle);
      } else {
        if (python.status === "ready") output(format(messages.pythonReady, python.installation.version.join("."), python.installation.executable));
        else {
          output(python.status === "missing" ? messages.pythonMissing : format(messages.pythonOutdated, python.installation.version.join("."), python.installation.executable));
          if (explicitPython) output(format(messages.pythonOverrideFailed, explicitPython));
          else {
            output(messages.pythonInstall);
            for (const command of pythonInstallCommands()) output(`  ${command}`);
          }
        }
        output(format(messages.backendPackageName, environment.tool.packageName ?? messages.backendValuePending));
        output(packageCopy[environment.packageStatus]);
        if (executable && environment.packageStatus === "outdated") {
          printCommand(upgradeLabels, formatBackendInstallCommand(executable, environment.tool.upgradeCommand ?? environment.tool.installCommand));
        } else if (executable && environment.packageStatus === "missing") {
          printCommand(installLabels, formatBackendInstallCommand(executable, environment.tool.installCommand));
        } else if (environment.packageStatus === "unconfigured") {
          output(format(messages.backendInstallCommand, messages.backendValuePending));
        }
        if (latestVersion && packageName && python.status === "ready" && environment.packageVersion) {
          output(format(messages.backendUpdateAvailable, latestVersion, environment.packageVersion));
          output(messages.backendUpgradeHint);
          printCommand(upgradeLabels, formatPipUpgradeCommand(python.installation.executable, packageName));
        }
        if (backendSpec) {
          output(format(messages.backendGenerateCommand, backendSpec.specPath) + (backendSpec.allowPlaintextSecrets ? " --allow-plaintext-secrets" : ""));
        } else if (executable) {
          printCommand(createLabels, formatBackendCreateCommand(executable, environment.tool.createCommand));
        } else {
          output(format(messages.backendCreateCommand, messages.backendValuePending));
        }
      }
      if (!environment.ready || python.status !== "ready") throw new Error(messages.backendPreparationIncomplete);
      backendPython = python.installation;
    }

    const projectRoot = path.resolve(directory);
    const createSpinner = prompter.isInteractive ? prompter.spinner(format(messages.creating, projectRoot)) : undefined;
    if (!prompter.isInteractive) output(format(messages.creating, projectRoot));
    let result: Awaited<ReturnType<typeof createWorkspace>>;
    try {
      result = await createWorkspace({
        projectRoot, frontend, template, locale,
        ...(ystLogin ? { ystLogin } : {}),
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
      createSpinner?.error(messages.createStepFailed);
      if (error instanceof BackendInitializationError) {
        throw new Error(format(messages.backendCreateFailed, error.output || messages.backendCreateFailedUnknown));
      }
      if (error instanceof BackendConfigError) throw new Error(backendConfigMessage(messages, error));
      if (error && typeof error === "object" && "code" in error && error.code === "EEXIST") throw new Error(format(messages.directoryExists, projectRoot));
      throw new Error(format(messages.createFailed, projectRoot, error instanceof Error ? error.message : String(error)));
    }
    if (prompter.isInteractive) {
      createSpinner?.stop(format(messages.created, result.projectRoot));
    } else {
      output(format(messages.created, result.projectRoot));
      if (result.frontend && (values["backend-config"] || result.backend)) output(format(messages.chatEndpoint, result.chatEndpoint));
    }
    if (ystLogin && result.frontend) {
      if (prompter.isInteractive) prompter.info(messages.ystBackendHint);
      else output(messages.ystBackendHint);
    }
    if (installDependencies) {
      let incomplete = false;
      const report = (status: DependencyInstallStatus, missing: string, failed: string, doneMessage: string) => {
        if (status === "cancelled") throw new Error(messages.installCancelled);
        if (status === "installed") {
          if (prompter.isInteractive) prompter.success(doneMessage);
          return false;
        }
        const detail = status === "missing" ? missing : failed;
        if (prompter.isInteractive) prompter.warn(detail);
        else output(detail);
        return true;
      };
      if (result.backend && backendPython) {
        if (prompter.isInteractive) prompter.info(messages.installBackend);
        else output(messages.installBackend);
        const [major, minor] = backendPython.version;
        incomplete = report(
          await installBackendDependencies(result.backend.projectRoot, `${major}.${minor}`),
          format(messages.installBackendMissing, result.backend.projectRoot),
          format(messages.installBackendFailed, result.backend.projectRoot),
          messages.installBackendDone,
        ) || incomplete;
      }
      if (result.frontend) {
        if (prompter.isInteractive) prompter.info(messages.installFrontend);
        else output(messages.installFrontend);
        incomplete = report(
          await installFrontendDependencies(result.frontend.projectRoot),
          format(messages.installFrontendMissing, result.frontend.projectRoot),
          format(messages.installFrontendFailed, result.frontend.projectRoot),
          messages.installFrontendDone,
        ) || incomplete;
      }
      if (incomplete) throw new Error(messages.installIncomplete);
    } else if (prompter.isInteractive) {
      prompter.info(messages.installSkipped);
    } else {
      output(messages.installSkipped);
    }
    if (prompter.isInteractive) {
      const summarySections: string[] = [];
      const metaLines = [format(messages.createSummaryDir, result.projectRoot)];
      if (result.frontend && (values["backend-config"] || result.backend)) {
        metaLines.push(format(messages.chatEndpoint, result.chatEndpoint));
      }
      summarySections.push(metaLines.join("\n"));

      if (result.frontend) {
        const frontendLines = [
          messages.createSummaryFrontendTitle,
          `  cd ${formatCdTarget(result.frontend.projectRoot)}`,
        ];
        if (!installDependencies) frontendLines.push("  pnpm install");
        frontendLines.push(`  pnpm dev              # ${messages.createSummaryFrontendDev}`);
        summarySections.push(frontendLines.join("\n"));
      }
      if (result.backend) {
        const backendLines = [
          messages.createSummaryBackendTitle,
          `  cd ${formatCdTarget(result.backend.projectRoot)}`,
        ];
        if (!installDependencies) backendLines.push("  uv sync");
        backendLines.push(`  uv run python main.py # ${messages.createSummaryBackendRun}`);
        summarySections.push(backendLines.join("\n"));
      }
      if (result.frontend) {
        summarySections.push([
          messages.createSummaryCreatorTitle,
          `  cd ${formatCdTarget(result.frontend.projectRoot)}`,
          `  pnpm dev:creator      # ${messages.createSummaryFrontendCreator}`,
        ].join("\n"));
      }
      prompter.note(summarySections.join("\n\n"), messages.createSummaryTitle);
      prompter.outro(messages.createOutro);
    } else {
      if (result.frontend) {
        output(format(messages.runFrom, result.frontend.projectRoot));
        output(messages.nextStepsFrontend);
        output(messages.nextStepsCreator);
      }
      if (result.backend) output(format(messages.nextStepsBackend, result.backend.projectRoot));
    }
  } finally {
    ownPrompter?.close();
  }
}
