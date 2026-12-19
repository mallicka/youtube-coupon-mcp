import { expect, test } from "bun:test";
import { buckets, cutoff, searchInput, syncInput, type Video } from "../src/config";
import { extract, grounded } from "../src/extractor";
import { rules } from "../src/rules";
import { cleanVtt, windows } from "../src/transcripts";
import { openIndex } from "../src/db";
import { startSync } from "../src/sync";

const v: Video = {
  id: "12345678901",
  channelId: "UCsBjURrPoezykLs9EqgamOA",
  channel: "Fireship",
  title: "Deploying apps",
  published: new Date().toISOString(),
  description:
    "Try Acme for 20% off: https://acme.test/go\nUse code FIRE20 for 20% off at https://acme.test/go",
};
const sample = {
  brand: "Acme",
  code: "FIRE20",
  url: "https://acme.test/go",
  discount: "20% off",
  evidence: "Use code FIRE20 for 20% off",
};

test("calendar month end and day overrides", () => {
  const now = new Date("2024-03-31T15:00:00Z");
  expect(cutoff({ months_back: 1 }, now)).toBe("2024-02-29T15:00:00.000Z");
  expect(cutoff({ months_back: 2, days: 7 }, now)).toBe("2024-03-24T15:00:00.000Z");
});
test("extracts adjacent links, preserves case, and ignores unrelated links", () => {
  expect(
    rules(
      "Apify (sponsor): https://apify.it/XYZ\nCode BRADAI for $25 in free credits",
      "description",
    )[0],
  ).toMatchObject({
    brand: "Apify",
    code: "BRADAI",
    discount: "$25 in free credits",
    url: "https://apify.it/XYZ",
  });
  expect(
    rules("Get 20% off with code Mixed_Case-3! https://acme.test/path?a=1&b=two.", "description")[0],
  ).toMatchObject({
    code: "Mixed_Case-3",
    url: "https://acme.test/path?a=1&b=two",
    discount: "20% off",
  });
  expect(rules("20% off at https://acme.test", "description")[0]).toMatchObject({ code: null });
  expect(
    rules(
      "Source code: https://github.com/user/repo\nI use code examples. Sponsor https://hello.com\nDiscord discount https://discord.gg/xyz",
      "description",
    ),
  ).toEqual([]);
});
test("model output must quote the source and use exact links and codes", () => {
  const deals = [
    sample,
    { ...sample, url: "javascript:alert(1)" },
    { ...sample, code: "FAKE" },
    { ...sample, evidence: "invented" },
  ];
  expect(grounded({ deals }, v.description)).toEqual([sample]);
  expect(() => grounded({ deals: [{}] }, v.description)).toThrow();
});
test("caption rolling overlap, cue markup, merged sponsor windows", async () => {
  const text = cleanVtt(
    "WEBVTT\n\n00:01.000 --> 00:02.000\nVisit <c>Acme</c> &amp; use code\n\n00:02.000 --> 00:04.000\nuse code FIRE20 for 20 percent off",
  );
  expect(text).toEqual("Visit Acme & use code FIRE20 for 20 percent off");
  expect(windows("hello world")).toEqual([]);
  expect(windows(text + " a".repeat(90) + " free trial")).toHaveLength(1);
  expect((await extract(text, "transcript", "rules"))[0].code).toBe("FIRE20");
});
test("FTS filters, updates, cross-source preference and untrusted query syntax", () => {
  const index = openIndex(":memory:");
  const search = (args: unknown) => index.search(searchInput.parse(args));
  index.save(v, "transcript", "x", [{ ...sample, code: "Fire20" }]);
  index.save(v, "description", "x", [sample]);
  expect(search({ query: '"fire20" Acme', bucket: "web-dev", codes_only: true }).deals).toMatchObject([
    { source: "description" },
  ]);
  expect(search({ query: "* OR NEAR()" }).total).toBe(0);
  expect(search({ bucket: "ai-builders" }).total).toBe(0);
  index.save(v, "description", "y", []);
  expect(search({ query: "depl" }).deals).toMatchObject([{ source: "transcript" }]);
  index.save(v, "transcript", "z", []);
  expect(search({}).total).toBe(0);
  expect(index.db.query("SELECT count(*) n FROM deals_fts").get()).toEqual({ n: 0 });
  index.db.close();
});
test("sync lease, negative caching, retries after caption failure, changed content", async () => {
  const index = openIndex(":memory:");
  const options = syncInput.parse({ channel: v.channelId, transcripts: true });
  let text = "no offers",
    attempts = 0;
  const services = {
    uploads: async () => [{ ...v, description: text }],
    extract,
    captions: async () => {
      if (!attempts++) throw new Error("Rate limited (429)");
      return "Use code FIRE20 for 20 percent off";
    },
  };
  const run = () => startSync(index, options, services);
  const first = run();
  expect(() => run()).toThrow("already running");
  expect(await first.done).toMatchObject({ scanned: 1, state: "partial", transcripts: 0 });
  expect(await run().done).toMatchObject({ cached: 1, state: "complete", transcripts: 1 });
  text = "Use code FIRE20 for 20% off at https://acme.test/go";
  expect(await run().done).toMatchObject({ cached: 0, scanned: 1, attempts: 0 });
  expect(index.search(searchInput.parse({})).total).toBe(1);
  index.db.close();
});
test("code on a second line, no invented split spoken code", () => {
  expect(rules("Save 30% at https://acme.example/deal\nUse code ACME30", "description")).toMatchObject([
    { code: "ACME30", discount: "Save 30%", url: "https://acme.example/deal" },
  ]);
  expect(rules("use code fire ship twenty for 20 percent off", "transcript")).toEqual([]);
});
test("product names in trial terms and standalone codes with credits", () => {
  expect(
    rules("Start a free 14-day Acme Secure trial: https://acme.test/go", "description"),
  ).toMatchObject([{ brand: "Acme", discount: "free 14-day Acme Secure trial", code: null }]);
  expect(rules("Try it free for 60 days: https://acme.test", "description")).toMatchObject([
    { discount: "free for 60 days" },
  ]);
  expect(rules("ACME-CREATOR (50$ credits)\nhttps://acme.test", "description")).toMatchObject([
    { brand: "Acme", discount: "50$ credits", code: "ACME-CREATOR" },
  ]);
});
test("multiword brand matches the linked domain", () => {
  expect(
    rules("Get a free trial at Micro Center: https://micro.center/offer", "description")[0].brand,
  ).toBe("Micro Center");
});

test("includes free API searches advertised by the creator", () => {
  expect(
    rules("Fireship viewers get 1,000 free searches: https://serpapi.com/fireship", "description"),
  ).toMatchObject([
    { discount: "1,000 free searches", url: "https://serpapi.com/fireship", code: null },
  ]);
});

test("ignores improvement percentages but keeps a first-month discount", () => {
  const text =
    "Get 1% better every week - https://example.org/newsletter\nGet 100% off Granola for your first month - https://go.granola.ai/jeff-su";
  expect(rules(text, "description")).toMatchObject([{ brand: "Granola", discount: "100% off" }]);
});
test("keeps both codes and benefits when the sponsor shares one link across tiers", () => {
  const text =
    "Book a tour at WeWork. Use 10ALIWORKS for 10% off a monthly membership, or \nuse ALIWORKS25 for 25% off pay-as-you-go bookings 👉 https://we.co/aliabdaal";
  expect(rules(text, "description")).toMatchObject([
    { brand: "WeWork", code: "10ALIWORKS", discount: "10% off", url: "https://we.co/aliabdaal" },
    { brand: "WeWork", code: "ALIWORKS25", discount: "25% off", url: "https://we.co/aliabdaal" },
  ]);
});
test("matches a pasted domain with a path and a code across an explicit continuation", () => {
  const text =
    "Copy this link for a free 30-day Manychat trial: get.manychat.com/course-creators?ref=ali\n\nOr use code: ALIABDAAL";
  expect(rules(text, "description")).toMatchObject([
    { brand: "Manychat", code: "ALIABDAAL", url: "https://get.manychat.com/course-creators?ref=ali" },
  ]);
  expect(rules("Free trial link below\n\nhttps://wakingup.com/ali", "description")).toHaveLength(1);
});

test("creator handles resolve to distinct IDs for sync and search", () => {
  const channels = Object.values(buckets).flatMap((group) => group.channels);
  expect(new Set(channels.map((c) => c.id)).size).toBe(channels.length);
  for (const creator of channels) {
    expect(searchInput.parse({ channel: creator.handle }).channel).toBe(creator.id);
    expect(syncInput.parse({ channel: creator.name }).channel).toBe(creator.id);
  }
  expect(searchInput.parse({ channel: "@NateHerk" }).channel).toBe("UC2ojq-nuP8ceeHqiroeKhBA");
  expect(syncInput.safeParse({ channel: "@unknown" }).success).toBeFalse();
});
test("ignores chapter headings, offer directories and missing-code instructions", () => {
  expect(rules("04:01 - Discount Link & Promo Code Setup", "description")).toEqual([]);
  expect(rules("PARTNERS & DISCOUNTED OFFERS\nShop | https://shop.test", "description")).toEqual([]);
  expect(
    rules("Get 20% off, no coupon code needed https://shop.test", "description")[0].code,
  ).toBeNull();
});

test("keeps upper limits on advertised savings", () => {
  expect(rules("Code TEST75 for up to 75% off https://shop.test", "description")[0].discount).toBe(
    "up to 75% off",
  );
});

test("a repeated creator code can apply to different merchants", async () => {
  const rows = await extract(
    [
      "Use code DEAL10 for 10% off https://store.test/ref",
      "Use code DEAL10 for 10% off https://store.test/ref",
      "Use code DEAL10 for 20% off https://acme.test/ref",
    ].join("\n"),
    "description",
    "rules",
  );
  expect(rows.map((d) => d.brand)).toEqual(["Store", "Acme"]);
});
