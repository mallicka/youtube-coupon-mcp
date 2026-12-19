import { env, type Video } from "./config.js";

async function request(path: string, params: Record<string, string>) {
  const key = env("YOUTUBE_API_KEY");
  if (!key) throw new Error("Set YOUTUBE_API_KEY in .env before syncing");
  const url = "https://www.googleapis.com/youtube/v3/" + path + "?" + new URLSearchParams(params);
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, {
      headers: { "X-Goog-Api-Key": key },
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    }).catch(() => null);
    if (res?.ok) return res.json() as Promise<{ items: any[]; nextPageToken?: string }>;
    if ((!res || res.status >= 500 || res.status === 429) && attempt < 2) {
      await new Promise((resolve) => setTimeout(resolve, 500 * 2 ** attempt));
      continue;
    }
    if (!res) throw new Error("Could not reach YouTube");
    const body = (await res.json().catch(() => null)) as any;
    const reason = body?.error?.errors?.[0]?.reason;
    throw new Error(
      "YouTube HTTP " + res.status + (/^[a-zA-Z]+$/.test(reason ?? "") ? " (" + reason + ")" : ""),
    );
  }
}

export async function uploads(id: string, since: string): Promise<Video[]> {
  const result = await request("channels", { part: "snippet,contentDetails", id });
  const channel = result.items[0];
  const playlistId = channel?.contentDetails?.relatedPlaylists?.uploads;
  if (!playlistId) throw new Error("No uploads playlist for " + id);
  const videos: Video[] = [];
  let pageToken = "";
  do {
    const page = await request("playlistItems", {
      playlistId,
      part: "snippet,contentDetails",
      maxResults: "50",
      pageToken,
      fields: "nextPageToken,items(contentDetails(videoId,videoPublishedAt),snippet(title,description))",
    });
    let older = false;
    for (const { snippet, contentDetails } of page.items) {
      if (!contentDetails.videoPublishedAt || !/^[\w-]{11}$/.test(contentDetails.videoId)) continue;
      const published = new Date(contentDetails.videoPublishedAt).toISOString();
      if (published < since) {
        older = true;
        continue;
      }
      if (Date.parse(published) > Date.now()) continue;
      videos.push({
        id: contentDetails.videoId,
        channelId: id,
        channel: channel.snippet.title,
        title: snippet.title,
        description: snippet.description ?? "",
        published,
      });
    }
    pageToken = older ? "" : (page.nextPageToken ?? "");
  } while (pageToken);
  return videos;
}
