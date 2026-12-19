import { readdir } from "node:fs/promises";
import { env } from "./config";
import { temporary, run } from "./process";
import { signal } from "./rules";

export function cleanVtt(vtt: string) {
  const words: string[] = [];
  for (const block of vtt.replaceAll("\r", "").split(/\n\s*\n/)) {
    const lines = block.split("\n");
    const start = lines.findIndex((l) => l.includes("-->"));
    if (start < 0) continue;
    const text = lines
      .slice(start + 1)
      .join(" ")
      .replace(/<[^>]+>/g, "")
      .replaceAll("&amp;", "&")
      .replaceAll("&gt;", ">")
      .replaceAll("&lt;", "<")
      .replaceAll("&#39;", "'")
      .replaceAll("&quot;", '"')
      .replaceAll("&nbsp;", " ")
      .trim();
    if (!text) continue;
    const cue = text.split(/\s+/);
    let overlap = Math.min(words.length, cue.length, 80);
    while (overlap && !cue.slice(0, overlap).every((w, i) => w === words[words.length - overlap + i]))
      overlap--;
    words.push(...cue.slice(overlap));
  }
  return words.join(" ");
}

export function windows(text: string) {
  const words = text.split(/\s+/);
  const spans: { a: number; b: number }[] = [];
  for (let i = 0; i < words.length; i += 25) {
    if (!signal.test(words.slice(i, i + 30).join(" "))) continue;
    const a = Math.max(0, i - 100),
      b = Math.min(words.length, i + 280);
    const last = spans.at(-1);
    if (last && a <= last.b && b - last.a <= 800) last.b = b;
    else spans.push({ a, b });
  }
  return spans.map(({ a, b }) => words.slice(a, b).join(" "));
}

export async function captions(id: string) {
  if (!/^[\w-]{11}$/.test(id)) throw new Error("Invalid video ID");
  return temporary(async (dir) => {
    const binary = env("YT_DLP_PATH") || Bun.which("yt-dlp") || "/opt/homebrew/bin/yt-dlp";
    await run(
      [
        binary,
        "--ignore-config",
        "--no-playlist",
        "--no-cache-dir",
        "--skip-download",
        "--write-subs",
        "--write-auto-subs",
        "--sub-langs",
        "en",
        "--sub-format",
        "vtt",
        "--retries",
        "1",
        "--sleep-subtitles",
        "4",
        "--sleep-requests",
        "1",
        "--no-progress",
        "-o",
        "captions.%(ext)s",
        "https://www.youtube.com/watch?v=" + id,
      ],
      dir,
      "",
      60000,
    );
    const files = await readdir(dir);
    const file = ["captions.en.vtt", "captions.en-orig.vtt"].find((f) => files.includes(f));
    if (!file) throw new Error("English captions unavailable");
    const text = cleanVtt(await Bun.file(dir + "/" + file).text());
    if (!text) throw new Error("Empty captions");
    return text;
  });
}
