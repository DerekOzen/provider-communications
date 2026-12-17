// Nifty — redirect handler (Cloudflare Pages Function). v4
// Managed by the dashboard — 301 Redirect Bulk Delete & Replace. Do not edit by hand.
//
// Jobs (all run ONLY after normal serving, and only when a request would otherwise 404 — real pages,
// assets and existing redirects are never touched; a path that looks like a file is left alone):
//  1) If this site has a live custom domain, send the Cloudflare *.pages.dev duplicate address to that
//     domain with a 301 (so the pages.dev copy doesn't linger or get indexed).
//  2) Old/deleted URL -> its redirect target, DIRECTLY. These sites use trailing-slash URLs, so an old
//     link requested without its slash (or in the wrong case) — exactly what Google indexed and what
//     people click — matches neither an asset nor Cloudflare's slash/case-sensitive _redirects, and
//     404s. REDIRECTS below is this site's own redirect map, keyed by the canonical (lowercase + single
//     trailing slash) old path; we send the visitor STRAIGHT to the final target in ONE 301 — no
//     /old -> /old/ -> /target chain, whatever capitalisation or trailing slash they used.
//  3) Otherwise, if only the slash/case differs from a real page, send them to its canonical form.
//
// v4 adds job 0, which runs first:
//  0) Never show a page the current build no longer has. After a page is unpublished, deleted or
//     moved, Cloudflare Pages can keep answering for its old URL from a stored copy for up to a week
//     (a new build does not clear it, and neither does "Purge everything"). A stored copy carries an
//     Age header; pages served from the current build do not. When a page response carries Age, the
//     handler asks the asset server again under a one-off query string — which a stored copy cannot
//     match — and uses THAT answer: the current page if it still exists, otherwise the normal "not
//     found" path below (so an old URL with a redirect rule is redirected, and one without is a 404).
//     Only page-like GET/HEAD requests are checked; /admin, /uploads and file-like paths never are.
//     If the second lookup fails for any reason, the original response is returned unchanged.

const REDIRECTS = {"/about/":"https://providercommunications.com/about","/certifications/":"https://providercommunications.com/about/certifications","/contact-us/":"https://providercommunications.com/contact","/dry-fire-alarm-system/":"https://providercommunications.com/services/fire-alarm-systems","/fibre-optics/":"https://providercommunications.com/services/fibre-optics","/home-automation/":"https://providercommunications.com/services/home-automation","/mobile-wireless-telecom/":"https://providercommunications.com/services/mobile-wireless-telecom","/nbn/":"https://providercommunications.com/services/fibre-optics/nbn-installation-civil-works","/networking/":"https://providercommunications.com/services/networking-transmission","/our-projects/":"https://providercommunications.com/projects","/project-and-design-management/":"https://providercommunications.com/services/engineering-project-design-management","/security-cctv/":"https://providercommunications.com/services/cctv-access-control","/portfolio/cyient/":"https://providercommunications.com/projects/cyient-telstra-small-cell","/portfolio/downer/":"https://providercommunications.com/projects/downer-telstra-wideband","/portfolio/ericsson/":"https://providercommunications.com/projects/ericsson-4g-5g-network-upgrades","/portfolio/kordia/":"https://providercommunications.com/projects/kordia-5g-network-upgrades","/portfolio/service-stream/":"https://providercommunications.com/projects/service-stream-nbn-bdod","/portfolio/tech2/":"https://providercommunications.com/projects/tech2-tpg-optical-fibre","/portfolio/ugl/":"https://providercommunications.com/projects/ugl-multi-sector-program","/portfolio/visionstream/":"https://providercommunications.com/projects/ventia-visionstream-telstra-optus-nbn"};

export async function onRequest(context) {
  const { request, next } = context;
  const url = new URL(request.url);

  // Health check — lets the dashboard confirm the handler is live on a site.
  if (url.pathname.toLowerCase() === "/__nifty-redirect-handler") {
    return new Response("nifty-redirect-handler-ok", {
      status: 200,
      headers: { "content-type": "text/plain", "cache-control": "no-store", "x-robots-tag": "noindex" },
    });
  }

  // 1) Send the Cloudflare *.pages.dev duplicate address to the live domain (301).
  if (url.hostname.endsWith(".pages.dev")) {
    url.protocol = "https:";
    url.hostname = "providercommunications.com";
    return Response.redirect(url.toString(), 301);
  }

  let res = await next();

  // 0) Is this a stored copy of a page the current build no longer has? (see the notes above)
  if (res.status === 200 && res.headers.has("age") && (request.method === "GET" || request.method === "HEAD")) {
    try {
      const p0 = url.pathname;
      const seg0 = p0.split("/").pop() || "";
      const lower0 = p0.toLowerCase();
      const pageLike = !/\.[a-z0-9]{1,8}$/i.test(seg0)
        && lower0 !== "/admin" && lower0.indexOf("/admin/") !== 0
        && lower0.indexOf("/uploads/") !== 0 && lower0.indexOf("/__") !== 0;
      const ct0 = (res.headers.get("content-type") || "").toLowerCase();
      const assets = context.env && context.env.ASSETS;
      if (pageLike && ct0.indexOf("text/html") === 0 && assets && typeof assets.fetch === "function" && !url.searchParams.has("__nf")) {
        const probe = new URL(url.toString());
        probe.searchParams.set("__nf", String(Date.now()));
        // A clean request: no If-None-Match / If-Modified-Since, so the answer is never a bare 304.
        const h = new Headers();
        const ae = request.headers.get("accept-encoding"); if (ae) h.set("accept-encoding", ae);
        const ac = request.headers.get("accept"); if (ac) h.set("accept", ac);
        const fresh = await assets.fetch(new Request(probe.toString(), { method: request.method, headers: h }));
        const fct = (fresh.headers.get("content-type") || "").toLowerCase();
        if (fresh.status === 404) res = fresh;                                           // gone from the build
        else if (fresh.status === 200 && fct.indexOf("text/html") === 0) res = fresh;    // still there: serve the current copy
        // anything else (a redirect to the slash form, an error…): leave the original response alone
      }
    } catch (e) { /* keep the original response */ }
  }
  if (res.status !== 404) return res;

  const path = url.pathname;
  const last = path.split("/").pop() || "";
  if (/\.[a-z0-9]{1,8}$/i.test(last)) return res; // looks like a file — leave alone

  // Canonical page form on these trailing-slash sites: lowercase, exactly one trailing slash.
  const canonical = path.toLowerCase().replace(/\/+$/, "") + "/";

  // 2) Old/deleted URL with a redirect -> straight to the final target (one hop), any case/slash.
  const target = REDIRECTS[canonical];
  if (target) return Response.redirect(new URL(target, url).toString(), 301);

  // 3) Only slash/case differs from a real page -> canonical form (the page itself then serves it).
  if (canonical !== path && canonical !== "/") {
    const u = new URL(url.toString());
    u.pathname = canonical;
    return Response.redirect(u.toString(), 301);
  }
  return res;
}
