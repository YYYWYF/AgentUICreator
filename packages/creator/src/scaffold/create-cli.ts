import { createInterface } from "node:readline/promises";
import path from "node:path";
import { parseArgs } from "node:util";
import { AGENT_UI_MODES, type AgentUIMode } from "@za38.03/agent-ui-creator/bootstrap";
import { enUS } from "../ui/i18n/en-US.js";
import { zhCN } from "../ui/i18n/zh-CN.js";
import { createWorkspace } from "./create-workspace.js";
import { pythonInstallCommands } from "./python-environment.js";
import { BackendConfigError } from "./backend-config.js";
import { formatBackendCreateCommand, formatBackendInstallCommand, inspectBackendEnvironment } from "./backend-environment.js";

function format(template: string, ...values: string[]) {
  return template.replace(/\{(\d+)\}/gu, (match, index: string) => values[Number(index)] ?? match);
}

const templateChoices: Readonly<Record<string, AgentUIMode>> = { "1": "assistant", "2": "embedded", "3": "platform" };

export async function runCreateCLI(args: string[]) {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, strict: true, options: {
    template: { type: "string" }, frontend: { type: "string" }, backend: { type: "boolean" },
    "backend-config": { type: "string" }, python: { type: "string" }, yes: { type: "boolean", short: "y" },
    locale: { type: "string" }, help: { type: "boolean", short: "h" },
  } });
  const messages = values.locale === "en-US" ? enUS.scaffold : zhCN.scaffold;
  const output = (value: string) => process.stdout.write(value + "\n");
  if (values.help) { output(messages.help); return; }
  if (values.locale !== undefined && values.locale !== "en-US" && values.locale !== "zh-CN") throw new Error(messages.invalidLocale);
  if (values.python !== undefined && !values.python.trim()) throw new Error(messages.invalidPython);
  if (positionals.length > 1) throw new Error(messages.invalidDirectory);
  let frontend = values.frontend ?? "agent-ui";
  let backend = values.backend === true;
  if (frontend !== "agent-ui" && frontend !== "none") throw new Error(messages.invalidFrontend);
  let directory = positionals[0];
  let selected = values.template;
  const chooseContent = values.frontend === undefined && values.backend === undefined;
  if (process.stdin.isTTY && !values.yes && (!directory || chooseContent || (frontend !== "none" && !selected))) {
    const prompt = createInterface({ input: process.stdin, output: process.stdout });
    const abort = new AbortController();
    const stop = () => abort.abort();
    process.once("SIGINT", stop);
    try {
      directory ??= (await prompt.question(messages.directoryPrompt, { signal: abort.signal })).trim();
      if (chooseContent) {
        const content = (await prompt.question(messages.contentPrompt, { signal: abort.signal })).trim() || "1";
        if (!["1", "2", "3"].includes(content)) throw new Error(messages.invalidContent);
        frontend = content === "2" ? "none" : "agent-ui";
        backend = content !== "1";
      }
      if (frontend !== "none" && !selected) {
        const choice = (await prompt.question(messages.templatePrompt, { signal: abort.signal })).trim() || "3";
        selected = templateChoices[choice] ?? choice;
        if (!AGENT_UI_MODES.some(mode => mode === selected)) throw new Error(messages.invalidTemplateChoice);
      }
    } finally { process.off("SIGINT", stop); prompt.close(); }
  }
  if (!directory?.trim()) throw new Error(messages.invalidDirectory);
  if (frontend === "none" && !backend) throw new Error(messages.noTemplate);
  selected ??= "platform";
  if (!AGENT_UI_MODES.some(mode => mode === selected)) throw new Error(messages.invalidTemplate);
  const template = selected as AgentUIMode;
  const locale: "en-US" | "zh-CN" = values.locale === "en-US" ? "en-US" : "zh-CN";

  // Backend preparation must finish before writing any part of the project.
  // A frontend-only request does not inspect Python or the backend package.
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
    output(format(messages.backendPackageName, environment.tool.packageName ?? messages.backendValuePending));
    if (environment.packageStatus === "missing" && python.status === "ready") {
      const command = formatBackendInstallCommand(python.installation.executable, environment.tool.installCommand);
      const usesPowerShell = process.platform === "win32" && Boolean(command?.startsWith("& '"));
      const label = usesPowerShell ? messages.backendInstallPowerShell : messages.backendInstallCommand;
      output(format(label, command ?? messages.backendValuePending));
    } else if (environment.packageStatus === "unconfigured") {
      output(format(messages.backendInstallCommand, messages.backendValuePending));
    }
    const createCommand = python.status === "ready" ? formatBackendCreateCommand(python.installation.executable, environment.tool.createCommand) : null;
    if (createCommand && environment.packageStatus === "ready") {
      const usesPowerShell = process.platform === "win32" && createCommand.startsWith("& '");
      const label = usesPowerShell ? messages.backendCreatePowerShell : messages.backendCreateCommand;
      output(format(label, createCommand));
    } else if (!environment.tool.createCommand) {
      output(format(messages.backendCreateCommand, messages.backendValuePending));
    }
    const selectedExecutable = python.status === "ready" ? python.installation.executable : "";
    const packageCopy = {
      ready: messages.backendPackageReady,
      missing: format(messages.backendPackageMissing, selectedExecutable),
      unavailable: format(messages.backendPackageUnavailable, selectedExecutable),
      unconfigured: messages.backendPackageUnconfigured,
      skipped: messages.backendPackageSkipped,
    };
    output(packageCopy[environment.packageStatus]);
    if (!environment.ready) throw new Error(messages.backendPreparationIncomplete);
    // The real backend creator is deliberately not fabricated by this check.
    throw new Error(messages.backendPending);
  }

  const projectRoot = path.resolve(directory);
  output(format(messages.creating, projectRoot));
  try {
    const result = await createWorkspace({
      projectRoot, frontend: "agent-ui", template, locale,
      readme: layout => {
        if (!layout.frontend) return messages.backendReadme;
        const directory = layout.frontend.directory;
        const connectionPath = directory === "." ? "src/backend-connection.json" : `${directory}/src/backend-connection.json`;
        return format(messages.readme, template, directory, connectionPath);
      },
      ...(values["backend-config"] ? { backendConfigPath: path.resolve(values["backend-config"]) } : {}),
    });
    output(format(messages.created, result.projectRoot));
    if (values["backend-config"]) output(format(messages.chatEndpoint, result.chatEndpoint));
    if (result.frontend) {
      output(format(messages.runFrom, result.frontend.projectRoot));
      output(messages.nextSteps);
    }
  } catch (error) {
    if (error instanceof BackendConfigError) {
      const copy = {
        ZA38_BACKEND_CONFIG_READ_FAILED: messages.backendConfigReadFailed,
        ZA38_BACKEND_CONFIG_INVALID: messages.backendConfigInvalid,
        ZA38_BACKEND_CONFIG_MULTIPLE_AGENTS: messages.backendConfigMultipleAgents,
      };
      throw new Error(copy[error.code]);
    }
    if (error && typeof error === "object" && "code" in error && error.code === "EEXIST") throw new Error(format(messages.directoryExists, projectRoot));
    throw new Error(format(messages.createFailed, projectRoot, error instanceof Error ? error.message : String(error)));
  }
}
