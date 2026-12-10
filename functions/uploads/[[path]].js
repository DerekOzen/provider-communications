// /uploads/<file> server — R2-aware, STATIC-FIRST.
//
// Every Nifty site serves its uploaded media at /uploads/<file>. Originally those files were only
// ever baked into the deploy (public/uploads in the site repo, committed via GitHub). Sites switched
// to Cloudflare R2 (dashboard → Media Library → "Move media to R2") store NEW uploads in the shared
// `nifty-media` bucket instead, so they're live the instant they're uploaded — no GitHub commit,
// no rate limit, no rebuild.
//
// SAFE BY DESIGN:
//   1. Serve the file from THIS deploy if it's there — exactly the original behaviour.
//   2. Only if the deploy doesn't have it AND this Pages project has the MEDIA binding + SITE_ID
//      variable (added by the dashboard when the site is switched), look it up in R2 under
//      "<SITE_ID>/uploads/<file>".
// A site without the binding behaves 100% as before — this file changes nothing until the
// dashboard switches that site to R2. Video byte-range requests (needed by iOS/Safari) are
// supported, and whole-file responses are edge-cached so repeat views don't touch R2.

const MEDIA_RE = /\.(png|jpe?g|gif|webp|svg|avif|ico|pdf|mp4|webm|ogv|mov|m4v)$/i;

function isMissing(res) {
  if (!res) return true;
  if (res.status === 404) return true;
  // A not-found fallback served as an HTML page with 200 must not shadow the real file in R2.
  if (res.status === 200 && /text\/html/i.test(res.headers.get("content-type") || "")) return true;
  return false;
}

function contentRange(r, size) {
  if (!r) return null;
  let start;
  let end;
  if (r.suffix != null) { start = Math.max(0, size - r.suffix); end = size - 1; }
  else { start = r.offset || 0; end = r.length != null ? start + r.length - 1 : size - 1; }
  return "bytes " + start + "-" + end + "/" + size;
}

export async function onRequest(context) {
  const { request, env, params, next } = context;
  if (request.method !== "GET" && request.method !== "HEAD") return next();

  // 1) Static first — the deployed file, untouched behaviour.
  const staticRes = await next();
  if (!isMissing(staticRes)) return staticRes;

  // 2) R2 fallback — only when this project is bound to the media bucket.
  const bucket = env.MEDIA;
  const siteId = String(env.SITE_ID || "").trim();
  if (!bucket || !siteId) return staticRes;

  const parts = Array.isArray(params.path) ? params.path : [params.path];
  const name = parts.filter(Boolean).join("/");
  if (!name || name.indexOf("..") !== -1 || !MEDIA_RE.test(name)) return staticRes;

  const key = siteId + "/uploads/" + name;
  const hasRange = request.headers.has("range");

  // Edge cache for whole-file GETs, so repeat views never touch R2.
  let cache = null;
  try { cache = typeof caches !== "undefined" ? caches.default : null; } catch (e) { cache = null; }
  const cacheKey = new Request(new URL(request.url).toString(), { method: "GET" });
  if (cache && request.method === "GET" && !hasRange) {
    try { const hit = await cache.match(cacheKey); if (hit) return hit; } catch (e) { /* cache is best-effort */ }
  }

  let obj;
  try {
    obj = request.method === "HEAD"
      ? await bucket.head(key)
      : await bucket.get(key, { range: request.headers, onlyIf: request.headers });
  } catch (e) {
    return staticRes;
  }
  if (!obj) return staticRes;

  const headers = new Headers();
  obj.writeHttpMetadata(headers);
  headers.set("etag", obj.httpEtag);
  headers.set("accept-ranges", "bytes");
  if (!headers.get("cache-control")) headers.set("cache-control", "public, max-age=31536000, immutable");

  if (request.method === "HEAD") {
    headers.set("content-length", String(obj.size));
    return new Response(null, { status: 200, headers });
  }
  // A conditional request (If-None-Match / If-Modified-Since) that's already satisfied → no body.
  if (!("body" in obj) || !obj.body) return new Response(null, { status: 304, headers });

  if (hasRange && obj.range) {
    const cr = contentRange(obj.range, obj.size);
    if (cr) headers.set("content-range", cr);
    return new Response(obj.body, { status: 206, headers });
  }

  const res = new Response(obj.body, { status: 200, headers });
  if (cache) { try { context.waitUntil(cache.put(cacheKey, res.clone())); } catch (e) { /* best-effort */ } }
  return res;
}
