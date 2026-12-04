import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import {
  hashAccountKey,
  toneFromUsedPct,
  unavailable,
  windowFromUsedPct,
  type UsageAccount,
  type UsageReport,
} from "@getpaseo/plugin/server/usage";
import type { Input } from "../shared/input.js";

const USAGE_URL = "https://opencode.ai/inference/go/v1/usage";

const credentialSchema = z
  .object({
    id: z.string(),
    integrationID: z.string(),
    label: z.string().optional(),
    active: z.boolean().optional(),
    value: z.object({ type: z.string(), key: z.string().optional() }).passthrough(),
  })
  .passthrough();

const windowSchema = z.object({
  status: z.string(),
  percent: z.number().finite(),
  resetsAt: z.string(),
});
const responseSchema = z.object({
  usage: z.object({ rolling: windowSchema, weekly: windowSchema, monthly: windowSchema }),
});

interface GoCredential {
  id: string;
  label: string;
  active: boolean;
  key: string;
}

function opencodeBinary(): string {
  const local = join(process.env.HOME || homedir(), ".opencode", "bin", "opencode");
  return existsSync(local) ? local : "opencode";
}

/** Reads the OpenCode login store through its own CLI. Keys stay in this process. */
function readGoCredentials(): Promise<GoCredential[]> {
  return new Promise((resolve, reject) => {
    execFile(
      opencodeBinary(),
      ["auth", "export"],
      { timeout: 15_000, maxBuffer: 1024 * 1024 },
      (error, stdout) => {
        if (error) return reject(new Error(`opencode auth export failed: ${error.message}`));
        try {
          const parsed = z.array(credentialSchema).parse(JSON.parse(stdout));
          resolve(
            parsed
              .filter((c) => c.integrationID === "opencode-go" && c.value.key)
              .map((c) => ({
                id: c.id,
                label: c.label || c.id,
                active: c.active === true,
                key: c.value.key as string,
              })),
          );
        } catch {
          reject(new Error("Could not parse opencode auth export output"));
        }
      },
    );
  });
}

export async function discover(): Promise<UsageAccount[]> {
  const credentials = await readGoCredentials().catch(() => []);
  return credentials.map((c) => ({
    key: hashAccountKey(`opencode-go:${c.id}`),
    label: c.label,
    harness: "OpenCode",
    input: { credentialId: c.id },
  }));
}

export async function fetchUsage(input: Input): Promise<UsageReport> {
  const credential = (await readGoCredentials()).find((c) => c.id === input.credentialId);
  if (!credential) throw new Error("This OpenCode Go credential no longer exists");

  const response = await fetch(USAGE_URL, {
    headers: { Authorization: `Bearer ${credential.key}`, Accept: "application/json" },
    signal: AbortSignal.timeout(15_000),
  });
  if (response.status === 401 || response.status === 403)
    return unavailable({ kind: "rejected", status: response.status, refreshedBy: "opencode" });
  if (!response.ok) throw new Error(`OpenCode Go usage API returned ${response.status}`);

  const data = responseSchema.parse(await response.json());
  const windows = (
    [
      ["rolling", "5-hour", "5h", data.usage.rolling, false],
      ["weekly", "Weekly", "wk", data.usage.weekly, true],
      ["monthly", "Monthly", "mo", data.usage.monthly, true],
    ] as const
  ).map(([id, label, shortLabel, value, summary]) =>
    windowFromUsedPct({
      id,
      label,
      shortLabel,
      summary,
      utilizationPct: value.percent,
      resetsAt: value.resetsAt,
      tone: value.status === "ok" ? toneFromUsedPct(value.percent) : "danger",
    }),
  );

  return {
    status: "available",
    planLabel: credential.active ? "Go · active" : "Go",
    windows,
    details: [
      { id: "active", label: "OpenCode active", value: credential.active ? "Yes" : "No" },
      { id: "key", label: "Key", value: `…${credential.key.slice(-4)}` },
    ],
  };
}
