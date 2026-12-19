import { z } from "zod";
import type { Source } from "./config";

export const output = z.strictObject({
  deals: z
    .array(
      z.strictObject({
        brand: z.string().trim().min(1).max(100),
        code: z
          .string()
          .regex(/^[\w-]{2,60}$/)
          .nullable(),
        discount: z.string().trim().min(1).max(240),
        url: z.string().max(2048).nullable(),
        evidence: z.string().trim().min(1).max(500),
      }),
    )
    .max(30),
});
export type Deal = z.infer<typeof output>["deals"][number];
// One creator code may be valid at several different stores in the same video.
export function uniqueDeals(deals: Deal[]) {
  const results = new Map<string, Deal>();
  for (const deal of deals) {
    const key = [deal.brand, deal.code || deal.url].join("|").toLowerCase();
    if (!results.has(key) || deal.url) results.set(key, deal);
  }
  return Array.from(results.values());
}

// Some creators omit the scheme. Require a domain and path, not just a dotted word.
const urlRE = /(?:https?:\/\/|(?<!\S)(?:[\w-]+\.)+[a-z]{2,}\/)[^\s<>"“”]+/giu;
export function links(text: string) {
  return (text.match(urlRE) ?? [])
    .map((s) => s.replace(/[.,!;:)\]}’']+$/g, ""))
    .map((s) => (/^https?:/i.test(s) ? s : "https://" + s))
    .filter((s) => {
      try {
        const u = new URL(s);
        return (
          !u.username &&
          !u.password &&
          u.hostname.includes(".") &&
          s.length <= 2048 &&
          !/(^|\.)(youtube\.com|youtu\.be|x\.com|twitter\.com|discord\.(gg|com)|instagram\.com|facebook\.com|github\.com|patreon\.com|linkedin\.com|tiktok\.com)$/i.test(
            u.hostname,
          )
        );
      } catch {
        return false;
      }
    });
}
const benefit =
  /(?:free \d+[- ](?:day|week|month|year)s? (?:[\w-]+ ){0,4}trial|free for \d+ (?:days?|weeks?|months?|years?)|\d+[$€£] (?:in )?credits?|free \d+ (?:gig|gb|tb) (?:flash drive|storage)|(?:up to\s+)?\d+(?:\.\d+)?\s*(?:%|percent)\s*(?:off|discount|savings?)|(?:save\s+(?:up to\s+)?\d+\s*%(?:\s*off)?|get\s+up to\s+\d+\s*%\s*off)|(?:save\s+|get\s+)?(?:up to\s+)?[$€£]\d[\d,.]*\s+(?:(?:in|worth of)\s+)?(?:off|(?:free\s+)?(?:[\w-]+ ){0,2}credits?)|save\s+[$€£]\d[\d,.]*|(?:\d+[- ](?:day|week|month|year)s? )?free trial|(?:first |get )?\d+ (?:days?|months?|weeks?) (?:for )?free|\d[\d,]* free (?:[\w-]+ ){0,3}(?:months?|days?|mins?|minutes?|credits?|searches|queries|requests)|(?:exclusive |special |extra )?discount\b|free (?:month|week|year)\b|free upgrade|free credits|half price|buy one get one(?: free)?)/i;
const promo =
  /\b(?:(?:use|enter|apply|with|using|redeem|try)\s+(?:(?:my|the|our|this)\s+)?(?:(?:promo|coupon|discount|referral)\s*)?code|(?:promo|coupon|discount|referral)\s*code|coupon)\b\s*(?:is\s+|[:=-]\s*)?["'“‘\x60*]*([\w-]{2,60})\b/i;
const stop =
  /^(?:for|is|at|to|and|from|will|with|this|that|the|below|here|in|on|like|to|your|when|as|or|of|you|it|can|link|editor|examples?|snippets?|review|base|mode|blocks?|quality|generator|changes?|instead|setup|discount|expires?|during|required|needed)$/i;
export const signal =
  /sponsor|brought to you by|coupon|discount|promo|(?:use|enter|with|apply|using|my|our|referral) (?:the |my )?code|code\s*[:=-]|(?:percent|%)\s*off|save |credits?|trial\b|free (?:for )?\d+|free (?:mins|minutes|months|searches|queries|requests)|(?:days?|months?) free|deal\b|half price|link in the description/i;

function detectCode(s: string) {
  if (/^\s*(?:source|example|sample|download) code\b/i.test(s)) return null;
  const standalone = /^([A-Z0-9_-]{4,50})\s+\((?:\d|[$€£])/.exec(s);
  const code =
    standalone?.[1] ??
    promo.exec(s)?.[1] ??
    /\b(?:Use|use|USE)\s+([A-Z0-9_-]{3,40})\s+for\s+\d+%\s+off\b/.exec(s)?.[1] ??
    /(?:^|\s[-|:]\s*)[Cc]ode[\s:=*-]+["'“]*([A-Z0-9_-]{3,40})\b/.exec(s)?.[1];
  return code && !stop.test(code) && !/^\d+$/.test(code) ? code : null;
}
function inferBrand(s: string, url: string | null) {
  const named =
    /\b(?:sponsored by|brought to you by|thanks to|at|from|with)\s+([A-Z][a-zA-Z0-9.-]{2,40})\b/.exec(s);
  if (url) {
    const parts = new URL(url).hostname.replace(/^www\./, "").split(".");
    const domain = (parts.at(-2) === "co" && parts.length > 2 ? parts.at(-3)! : parts.at(-2)!).replace(
      /-sdk$/,
      "",
    );
    // Some brands split their name across the domain and suffix.
    const words = s.split(/[^\w-]+/);
    const pair = words.findIndex(
      (w, i) => w.toLowerCase() === domain && words[i + 1]?.toLowerCase() === parts.at(-1),
    );
    if (pair >= 0) return words.slice(pair, pair + 2).join(" ");
    const phrase = words.findIndex(
      (w, i) => w && words[i + 1] && (w + words[i + 1]).toLowerCase() === domain,
    );
    if (phrase >= 0) return words.slice(phrase, phrase + 2).join(" ");
    if (named && domain.length <= 3 && named[1].toLowerCase().startsWith(domain))
      return named[1].replace(/\.$/, "");
    const match = words.find((w) => w.toLowerCase() === domain);
    if (match) return match;
    if (!/^(?:bit|tinyurl|geni|shorturl|t|rebrand|go|amzn)$/.test(domain))
      return domain.charAt(0).toUpperCase() + domain.slice(1);
  }
  return named?.[1] ?? "Unidentified offer";
}

export function rules(text: string, source: Source): Deal[] {
  const lines = text.split(/\r?\n/);
  const found: Deal[] = [];
  for (let i = 0; i < lines.length; i++) {
    let s = lines[i].trim();
    const plain = s.replace(urlRE, " ");
    if (!signal.test(plain) && !benefit.test(plain) && !detectCode(plain)) continue;
    // A single destination can apply to two different membership tiers.
    const previous = lines[i - 1]?.trim() || "";
    const next = lines[i + 1]?.trim() || "";
    const shared = (a: string, b: string) =>
      source === "description" &&
      /\bor$/i.test(a) &&
      !!detectCode(a) &&
      !!detectCode(b) &&
      !links(a).length &&
      links(b).length === 1;
    const firstTier = shared(s, next);
    const secondTier = shared(previous, s);
    if (firstTier) s += " " + next;
    else if (secondTier) s = previous + " " + s;
    else if (!s.match(urlRE) && source === "description") {
      // Cross a blank line only for explicit link or code continuations.
      const after = next || (/\blink\b/i.test(s) ? lines[i + 2]?.trim() || "" : "");
      const before = previous || (/^or use\b/i.test(s) ? lines[i - 2]?.trim() || "" : "");
      const compatible = (line: string) =>
        links(line).length === 1 &&
        !detectCode(line) &&
        (!benefit.test(line) || (!!detectCode(plain) && !benefit.test(plain)));
      if (/^.{0,10}https?:\/\//.test(after) && compatible(after)) s += " " + after;
      else if (compatible(before)) s = before + " " + s;
      else if (compatible(after)) s += " " + after;
    }
    const clean = s.replace(urlRE, " ").replace(/\s+/g, " ").trim();
    const url = links(s)[0] ?? null;
    let code = detectCode(plain.trim()) ?? detectCode(clean);
    if (source === "transcript" && code && !/[0-9]/.test(code) && code !== code.toUpperCase())
      code = null;
    const discount = benefit.exec(secondTier ? plain : clean)?.[0];
    if (!code && !(url && discount)) continue;
    if (
      !discount &&
      (!code ||
        (!/[0-9]/.test(code) &&
          code !== code.toUpperCase() &&
          !/coupon|promo|checkout|redeem/i.test(clean)))
    )
      continue;
    if (source === "transcript" && code && !discount && !/promo|coupon|checkout/i.test(clean)) continue;
    const start = Math.max(0, s.indexOf(code ?? discount!) - 180);
    const deal = {
      brand: inferBrand(clean, url),
      code,
      discount: discount?.replace(/^get\s+/i, "") ?? "Promo code",
      url,
      evidence: s.slice(start, start + 500),
    };
    found.push(deal);
  }
  return found.filter(
    (d) =>
      d.code ||
      !found.some((other) => other.code && other.url === d.url && other.discount === d.discount),
  );
}
