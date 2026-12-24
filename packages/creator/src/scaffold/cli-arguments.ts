import { parseArgs, type ParseArgsConfig } from "node:util";
import { enUS } from "../ui/i18n/en-US.js";
import { zhCN } from "../ui/i18n/zh-CN.js";

/** Keep strict Node parsing and its error codes. Never echo raw option values. */
export function parseScaffoldArgs<const T extends ParseArgsConfig & { args: string[] }>(config: T) {
  try {
    return parseArgs(config);
  } catch (error) {
    if (!(error instanceof Error) || !("code" in error)
      || (error.code !== "ERR_PARSE_ARGS_UNKNOWN_OPTION" && error.code !== "ERR_PARSE_ARGS_INVALID_OPTION_VALUE")) throw error;
    let locale: string | undefined;
    for (const [index, arg] of config.args.entries()) {
      if (arg === "--") break;
      if (arg === "--locale") locale = config.args[index + 1];
      if (arg.startsWith("--locale=")) locale = arg.slice("--locale=".length);
    }
    const messages = locale === "en-US" ? enUS.scaffold : zhCN.scaffold;
    // Node exposes the flag only in its diagnostic. Ignore the rest, including suggested values.
    const flag = /'(?:-\w, )?(-{1,2}[\w-]+)(?:'| )/u.exec(error.message)?.[1];
    const option = flag && config.options?.[flag.slice(2)];
    const template = !flag ? messages.invalidArguments
      : error.code === "ERR_PARSE_ARGS_UNKNOWN_OPTION" ? messages.unknownOption
      : option && option.type === "boolean" ? messages.unexpectedOptionValue : messages.optionValueRequired;
    throw Object.assign(new Error(`${template.replace("{0}", flag ?? "")} [${error.code}]`), { code: error.code });
  }
}
