import type { PluginServerContext } from "@getpaseo/plugin/server";
import { discover, fetchUsage } from "./server/usage";
import { inputSchema } from "./shared/input";

export default function contribute(server: PluginServerContext) {
  server.registerUsageSource({
    id: "opencode-go-multi",
    label: "OpenCode Go",
    icon: "icon.svg",
    input: inputSchema,
    discover: (scope) => (scope.kind === "global" ? discover() : Promise.resolve([])),
    fetch: (input) => fetchUsage(inputSchema.parse(input)),
  });
  return () => {};
}
