#!/usr/bin/env node
import { runBackendUpgradeCLI } from "./scaffold/backend-upgrade.js";
import { runCreateCLI } from "./scaffold/create-cli.js";
import { zhCN } from "./ui/i18n/zh-CN.js";

try {
  const [command, ...args] = process.argv.slice(2);
  if (command === "create") await runCreateCLI(args);
  else if (command === "plugin") {
    const { runPluginCLI } = await import("./scaffold/plugin-cli.js");
    await runPluginCLI(args);
  } else if (command === "backend") await runBackendUpgradeCLI(args);
  else if (command === undefined || command === "--help" || command === "-h") process.stdout.write(zhCN.scaffold.rootHelp + "\n");
  else throw new Error(zhCN.scaffold.unknownCommand.replace("{0}", command));
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
