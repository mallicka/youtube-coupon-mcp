import { parseArgs } from "node:util";
import { openIndex } from "./db";
import { searchInput, syncInput } from "./config";
import { startSync } from "./sync";

const { values } = parseArgs({
  args: process.argv.slice(2).filter((a) => a !== "--"),
  options: {
    channel: { type: "string" },
    bucket: { type: "string" },
    days: { type: "string" },
    months: { type: "string" },
    provider: { type: "string" },
    transcripts: { type: "boolean" },
    "transcript-limit": { type: "string" },
    force: { type: "boolean" },
  },
});
const options = syncInput.parse({
  channel: values.channel,
  bucket: values.bucket,
  days: values.days === undefined ? undefined : Number(values.days),
  months_back: Number(values.months ?? 1),
  provider: values.provider,
  transcripts: values.transcripts,
  force: values.force,
  transcript_limit: Number(values["transcript-limit"] ?? 5),
});
const index = openIndex();
try {
  const report = await startSync(index, options).done;
  const { channel, bucket, days, months_back } = options;
  console.log(
    JSON.stringify(
      { report, ...index.search(searchInput.parse({ channel, bucket, days, months_back })) },
      null,
      2,
    ),
  );
  if (report.failures) process.exitCode = 1;
} finally {
  index.db.close();
}
