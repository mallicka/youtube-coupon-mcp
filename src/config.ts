import { resolve } from "node:path";
import { parseEnv } from "node:util";
import { readFileSync, existsSync } from "node:fs";
import { z } from "zod";
import config from "../config/buckets.json" with { type: "json" };
import { fileURLToPath } from "node:url";

export const root = fileURLToPath(new URL("../", import.meta.url)).replace(/\/$/, "");
const envPath = resolve(root, ".env");
const local = existsSync(envPath) ? parseEnv(readFileSync(envPath, "utf8")) : {};
export const env = (key: string) => process.env[key] ?? local[key];

export const channelId = z.string().regex(/^UC[\w-]{22}$/);
export const buckets = z
  .record(
    z.string().regex(/^[a-z0-9-]+$/),
    z.object({
      name: z.string(),
      channels: z
        .array(
          z.object({ name: z.string(), id: channelId, handle: z.string().startsWith("@").optional() }),
        )
        .nonempty(),
    }),
  )
  .parse(config);
const normalize = (name: string) => name.toLowerCase().replace(/^@/, "").replaceAll(" ", "");
const aliases = new Map<string, string>();
for (const { channels } of Object.values(buckets)) {
  for (const { name, id, handle } of channels) {
    for (const alias of [name, handle]) if (alias) aliases.set(normalize(alias), id);
  }
}
const channelFilter = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .overwrite((value) => aliases.get(normalize(value)) ?? value)
  .refine(
    (value) => channelId.safeParse(value).success,
    "Unknown creator. Use list_buckets or a UC channel ID.",
  );
const filters = {
  bucket: z.enum(["all", ...Object.keys(buckets)]).default("all"),
  days: z.number().int().min(1).max(730).optional().describe("Overrides months_back"),
  channel: channelFilter.optional().describe("Configured creator name, @handle or YouTube channel ID"),
};
export const searchInput = z.strictObject({
  ...filters,
  months_back: z.number().int().min(1).max(24).default(3),
  query: z.string().trim().max(128).default(""),
  source: z.enum(["description", "transcript"]).optional(),
  codes_only: z.boolean().default(false),
  limit: z.number().int().min(1).max(100).default(25),
  offset: z.number().int().min(0).max(100000).default(0),
});
export const syncInput = z.strictObject({
  ...filters,
  months_back: z.number().int().min(1).max(24).default(1),
  provider: z.enum(["rules", "ollama", "codex-cli", "claude-cli"]).default("rules"),
  transcripts: z.boolean().default(false).describe("Fetch English captions with yt-dlp"),
  transcript_limit: z
    .number()
    .int()
    .min(1)
    .max(50)
    .default(5)
    .describe("Max new caption attempts, newest first"),
  force: z.boolean().default(false).describe("Reprocess unchanged sources"),
});
export type Sync = z.infer<typeof syncInput>;
export type Search = z.infer<typeof searchInput>;
export type Source = "description" | "transcript";
export type Video = {
  id: string;
  title: string;
  published: string;
  channelId: string;
  channel: string;
  description: string;
};
export function cutoff(input: Pick<Sync, "days" | "months_back">, now = new Date()) {
  const date = new Date(now);
  if (input.days) date.setUTCDate(date.getUTCDate() - input.days);
  else {
    const day = date.getUTCDate();
    date.setUTCMonth(date.getUTCMonth() - input.months_back + 1, 0);
    date.setUTCDate(Math.min(day, date.getUTCDate()));
  }
  return date.toISOString();
}
export function channelIds(bucket: string) {
  return [
    ...new Set(
      (bucket === "all" ? Object.values(buckets) : [buckets[bucket]]).flatMap((b) =>
        b.channels.map((c) => c.id),
      ),
    ),
  ];
}
