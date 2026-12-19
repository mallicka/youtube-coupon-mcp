const $ = (id) => document.getElementById(id);
const paths = {
  plug: "M14 3v5m-5-5v5m-3 0h11v4a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5V8Zm5 9v4",
  activity: "M2 12h5l3-9 4 18 3-9h5",
  search: "M17 10.5a6.5 6.5 0 1 1-13 0 6.5 6.5 0 1 1 13 0ZM16 16l5 5",
  calendar: "M4 6h16v15H4zM4 10h16M8 3v5m8-5v5",
  group: "M13 8a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0ZM2 20c0-8 15-8 15 0M16 5a3 3 0 0 1 0 6m2 3q4 1 4 6",
  down: "m6 9 6 6 6-6",
  refresh: "M20 5v6h-6M4 19v-6h6M20 11a8 8 0 0 0-15-3m-1 5a8 8 0 0 0 15 3",
  copy: "M9 9h11v12H9zM5 15H3V3h11v2",
  link: "m9 15 6-6m-4-2 3-3a4.5 4.5 0 0 1 6 6l-3 3m-4 4-3 3a4.5 4.5 0 0 1-6-6l3-3",
  open: "M5 19 19 5M6 5h13v13",
  info: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 11v5m0-9v.5",
  close: "M5 5l14 14M5 19 19 5",
};
function icon(key) {
  const i = document.createElement("template");
  // Only static icon paths go through the HTML parser.
  const shape =
    key === "youtube"
      ? '<rect x="1" y="4" width="22" height="16" rx="5" fill="currentColor"/><path d="M10 8v8l6-4" fill="white"/>'
      : key === "apify"
        ? '<path fill="#f89c29" d="M1 5 11 1v10L1 15Z"/><path fill="#2ac78d" d="m13 1 10 4v10l-10-4Z"/><path fill="#4683ee" d="m2 17 10-4 10 4-10 5Z"/>'
        : '<path fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" d="' +
          paths[key] +
          '"/>';
  i.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true">' + shape + "</svg>";
  return i.content.firstChild;
}
document.querySelectorAll("[data-icon]").forEach((el) => el.replaceWith(icon(el.dataset.icon)));
function el(tag, cls = "", ...children) {
  const node = document.createElement(tag);
  node.className = cls;
  node.append(...children);
  return node;
}
function link(url, cls, ...children) {
  const a = el("a", cls, ...children);
  a.href = url;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  return a;
}
function button(cls, click, ...children) {
  const b = el("button", cls, ...children);
  b.onclick = click;
  return b;
}
let timeout;
function notify(message) {
  clearTimeout(timeout);
  $("toast").textContent = message;
  $("toast").hidden = false;
  timeout = setTimeout(() => ($("toast").hidden = true), 3000);
}
async function copy(value, b) {
  try {
    await navigator.clipboard.writeText(value);
  } catch {
    const field = el("textarea", "clipboard");
    field.value = value;
    ($("modal").open ? $("modal") : document.body).append(field);
    field.select();
    try {
      if (!document.execCommand("copy")) return window.prompt("Copy this text", value);
    } finally {
      field.remove();
      b.focus();
    }
  }
  const nodes = [...b.childNodes];
  b.disabled = true;
  b.textContent = "Copied!";
  setTimeout(() => {
    b.replaceChildren(...nodes);
    b.disabled = false;
  }, 1300);
}
function dialog(title, ...children) {
  delete $("modal").dataset.history;
  $("settings").hidden = true;
  $("title").textContent = title;
  $("content").replaceChildren(...children);
  if (!$("modal").open) $("modal").showModal();
}
$("close").onclick = () => $("modal").close();
$("connect").onclick = () => {
  const url = location.origin + "/mcp";
  dialog(
    "MCP setup",
    el(
      "p",
      "",
      "Add this Streamable HTTP URL in your MCP client. Keep the local server running while connected.",
    ),
    el("pre", "", url),
    button("primary", (e) => copy(url, e.currentTarget), icon("copy"), "Copy URL"),
    el(
      "p",
      "",
      "Try asking “Find Apify coupons from Fireship in the last six months and show the source videos.”",
    ),
  );
};
const date = (iso, year = false) =>
  new Date(iso).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: year ? "numeric" : undefined,
  });
function details(d) {
  dialog(
    d.brand,
    el("p", "", d.discount + " · " + date(d.published_at, true)),
    el("blockquote", "", d.evidence),
    el(
      "p",
      "",
      d.channel_name + " · " + (d.source === "description" ? "Video description" : "Captions"),
    ),
    link(d.video_url, "", icon("youtube"), d.video_title),
  );
  if (d.url) $("content").append(link(d.url, "", icon("open"), "Visit " + new URL(d.url).hostname));
}
function row(d) {
  const name = d.brand.toLowerCase();
  const tile = el(
    "span",
    "tile " + name.replace(/[^a-z]/g, ""),
    name === "apify" ? icon("apify") : d.brand[0].toUpperCase(),
  );
  tile.setAttribute("aria-hidden", "true");
  const brand = button("brand", () => details(d), tile, d.brand);
  brand.title = "View original offer";
  const code = d.code
    ? button("code", (e) => copy(d.code, e.currentTarget), d.code, icon("copy"))
    : el("span", "linkOnly", icon("link"), "Link only");
  if (d.code) code.title = "Copy " + d.code;
  const creator = link(d.video_url, "creator", icon("youtube"), d.channel_name);
  creator.title = d.video_title;
  const go = link(d.url || d.video_url, "open", icon("open"));
  go.title = "Open " + new URL(go.href).hostname;
  go.setAttribute("aria-label", go.title);
  const published = el(
    "time",
    "",
    date(d.published_at, new Date(d.published_at).getFullYear() !== new Date().getFullYear()),
  );
  published.dateTime = d.published_at;
  return el("article", "grid", brand, el("span", "discount", d.discount), code, creator, published, go);
}
async function api(path, options) {
  const res = await fetch("/api/" + path, options);
  const result = await res.json();
  if (!res.ok) throw new Error(result.error || "Request failed");
  return result;
}
let offset = 0,
  seq = 0,
  timer,
  latest = {};
const limit = 12;
function filters(bucket, period) {
  return {
    bucket: $(bucket).value,
    ...($(period).value === "week" ? { days: 7 } : { months_back: Number($(period).value) }),
  };
}
async function search(reset = true) {
  if (reset) offset = 0;
  const request = ++seq;
  const params = new URLSearchParams({
    ...filters("bucket", "period"),
    query: $("query").value,
    codes_only: $("codes").checked,
    offset,
    limit,
  });
  try {
    const { deals, total } = await api("deals?" + params);
    if (request !== seq) return;
    $("count").textContent = total;
    $("rows").replaceChildren(...deals.map(row));
    if (!deals.length)
      $("rows").append(
        el(
          "div",
          "empty",
          el("h2", "", "No offers found"),
          el("p", "", "Try a wider date range or sync more videos."),
        ),
      );
    $("pagination").hidden = total <= limit;
    $("range").textContent = offset + 1 + "–" + (offset + deals.length) + " of " + total;
    $("prev").disabled = !offset;
    $("next").disabled = offset + limit >= total;
  } catch (e) {
    notify(e.message);
  }
}
$("next").onclick = () => {
  offset += limit;
  search(false);
};
$("prev").onclick = () => {
  offset = Math.max(0, offset - limit);
  search(false);
};
$("query").oninput = () => {
  clearTimeout(timer);
  timer = setTimeout(search, 160);
};
for (const id of ["period", "bucket", "codes"]) $(id).onchange = () => search();
document.addEventListener("keydown", (e) => {
  if (e.key === "/" && !$("modal").open && document.activeElement !== $("query")) {
    e.preventDefault();
    $("query").focus();
  }
});
function updateStatus(data) {
  const running = data.state === "running";
  const completed = latest.state && !running && data.finished && data.finished !== latest.finished;
  latest = data;
  $("sync").disabled = running;
  $("history").classList.toggle("warn", !["idle", "running", "complete"].includes(data.state));
  if (data.videos !== undefined)
    $("stats").textContent = data.videos + " videos indexed across " + data.channels + " creators";
  $("status").textContent = running
    ? data.attempts
      ? "Checking captions · " + data.attempts
      : data.total
        ? "Syncing " + (data.scanned + data.cached) + " / " + data.total
        : "Checking uploads…"
    : data.state === "complete"
      ? "Synced " + date(data.finished)
      : data.state === "idle"
        ? "Ready to sync"
        : "Sync " + data.state;
  $("history").title = $("status").textContent + " · View details";
  if ($("modal").open && $("modal").dataset.history) showHistory();
  if (completed) {
    search();
    notify("Sync " + data.state + " · " + data.extracted + " offers processed");
  }
}
async function poll() {
  try {
    updateStatus(await api("status"));
  } catch {
    $("status").textContent = "Disconnected";
  }
  pollTimer = setTimeout(poll, latest.state === "running" ? 1000 : 15000);
}
function showHistory() {
  const d = latest;
  dialog(
    "Sync " + (d.state || "status"),
    el(
      "p",
      "",
      d.started
        ? new Date(d.started).toLocaleString() + " · " + d.provider
        : "Run your first sync to populate the library.",
    ),
  );
  if (d.started)
    $("content").append(
      el(
        "p",
        "",
        d.scanned +
          " descriptions scanned, " +
          d.cached +
          " unchanged. " +
          d.transcripts +
          " of " +
          d.attempts +
          " caption requests succeeded. " +
          d.extracted +
          " offers processed.",
      ),
    );
  for (const error of d.errors || []) $("content").append(el("p", "", error));
  $("modal").dataset.history = "true";
}
$("history").onclick = showHistory;
$("sync").onclick = () => {
  dialog(
    "Sync videos",
    el("p", "", "Check YouTube for new and edited offers. Unchanged descriptions are skipped."),
  );
  $("syncPeriod").value = $("period").value;
  $("syncBucket").value = $("bucket").value;
  $("settings").hidden = false;
};
$("settings").onsubmit = async (e) => {
  e.preventDefault();
  const options = {
    ...filters("syncBucket", "syncPeriod"),
    provider: $("provider").value,
    transcripts: $("captions").checked,
  };
  try {
    updateStatus(
      await api("sync", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(options),
      }),
    );
    $("bucket").value = $("syncBucket").value;
    $("period").value = $("syncPeriod").value;
    $("modal").close();
    search();
    clearTimeout(pollTimer);
    pollTimer = setTimeout(poll, 1000);
  } catch (e) {
    $("content").textContent = e.message;
  }
};
let pollTimer;
async function init() {
  const { buckets, cli } = await api("buckets");
  for (const [id, b] of Object.entries(buckets)) $("bucket").add(new Option(b.name, id));
  for (const [from, to] of [
    ["bucket", "syncBucket"],
    ["period", "syncPeriod"],
  ])
    $(to).replaceChildren(...Array.from($(from).options, (o) => o.cloneNode(true)));
  if (cli) for (const p of ["codex-cli", "claude-cli"]) $("provider").add(new Option(p + " · cloud", p));
  search();
  poll();
}
init().catch((e) => notify(e.message));
