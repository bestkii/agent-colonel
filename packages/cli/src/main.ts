#!/usr/bin/env node
import { parseArgs } from "node:util";
import { resolve } from "node:path";
import { z } from "zod";

const help = [
  "Agent Colonel",
  "  colonel init [directory] [--dry-run]",
  "  colonel validate [directory]",
  "  colonel serve [--config FILE] [--port NUMBER]",
  "  colonel sync [--config FILE] [--hub-dir DIR] [--hub-repo OWNER/REPO] [--output FILE | --site-dir DIR] [--dry-run]",
].join("\n");

async function main([command, ...args]: string[]) {
  if (!command || command === "--help" || command === "-h") {
    console.log(help);
    return;
  }
  switch (command) {
    case "init": {
      const { values, positionals } = parseArgs({ args, options: { "dry-run": { type: "boolean" } }, allowPositionals: true });
      if (positionals.length > 1) throw new Error("Specify one Hub directory.");
      const { init } = await import("./commands/init.js");
      await init(resolve(positionals[0] ?? "."), values["dry-run"] ?? false);
      return;
    }
    case "validate": {
      const { positionals } = parseArgs({ args, allowPositionals: true });
      if (positionals.length > 1) throw new Error("Specify one Hub directory.");
      const { validate } = await import("./commands/validate.js");
      process.exitCode = await validate(resolve(positionals[0] ?? "."));
      return;
    }
    case "serve": {
      const { values } = parseArgs({ args, options: { config: { type: "string" }, port: { type: "string" } } });
      const { serve, loadLocalConfig, resolveLocalConfig } = await import("./commands/serve.js");
      const { LocalConfigSchema } = await import("../../shared/src/schema/config.js");
      const config = await loadLocalConfig(resolveLocalConfig(values.config));
      const port = values.port === undefined ? config.port : LocalConfigSchema.shape.port.parse(Number(values.port));
      const runtime = await serve({ ...config, port });
      const stop = () => void runtime.close().catch(() => { process.exitCode = 1; });
      process.once("SIGINT", stop);
      process.once("SIGTERM", stop);
      return;
    }
    case "sync": {
      const { values } = parseArgs({ args, options: {
        config: { type: "string" }, "hub-dir": { type: "string" }, "hub-repo": { type: "string" },
        output: { type: "string" }, "site-dir": { type: "string" }, "dry-run": { type: "boolean" },
      } });
      if (values.output !== undefined && values["site-dir"] !== undefined) throw new Error("Specify either --output or --site-dir.");
      const { sync, loadSyncConfig } = await import("./commands/sync.js");
      const { SyncConfigSchema } = await import("../../shared/src/schema/config.js");
      const config = values.config ? await loadSyncConfig(resolve(values.config)) : {};
      const parsed = SyncConfigSchema.parse({ ...config,
        hub_repo: values["hub-repo"] ?? ("hub_repo" in config ? config.hub_repo : process.env.GITHUB_REPOSITORY),
        hub_path: values["hub-dir"] ?? ("hub_path" in config ? config.hub_path : "."),
      });
      await sync({ ...parsed, hub_path: resolve(parsed.hub_path) },
        { output: resolve(values.output ?? "snapshot.json"), siteDir: values["site-dir"] === undefined ?
          undefined : resolve(values["site-dir"]), dryRun: values["dry-run"] });
      return;
    }
    default:
      throw new Error("Unknown command. Run colonel --help.");
  }
}

main(process.argv.slice(2)).catch((error: unknown) => {
  let message = "Command failed.";
  if (error instanceof z.ZodError) message = "Configuration or snapshot schema validation failed.";
  else if (error instanceof Error && !("code" in error)) message = error.message;
  // Avoid printing OS errors with absolute paths, Zod input values or credentials.
  console.error(message);
  process.exitCode = 1;
});
