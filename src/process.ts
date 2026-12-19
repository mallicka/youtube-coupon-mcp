import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

export async function temporary<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "youtube-coupon-"));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export async function run(cmd: string[], cwd: string, input = "", timeout = 90000) {
  const env = { ...process.env };
  delete env.YOUTUBE_API_KEY;
  const child = Bun.spawn(cmd, { cwd, env, stdin: new Blob([input]), stdout: "pipe", stderr: "pipe" });
  const timer = setTimeout(() => child.kill("SIGKILL"), timeout);
  try {
    const [exit, stdout, stderr] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ]);
    if (exit !== 0) {
      if (stderr.includes("429")) throw new Error("Rate limited (429)");
      if (/sign in to confirm/i.test(stderr)) throw new Error("YouTube requested sign-in");
      throw new Error(cmd[0] + " failed or timed out. Check installation and access.");
    }
    return stdout;
  } finally {
    clearTimeout(timer);
  }
}
