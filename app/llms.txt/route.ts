import fs from "fs";
import path from "path";
import { site } from "@/lib/site";

// llms.txt (llmstxt.org): a Markdown map of the site for AI assistants and answer engines.
// Framework v1.3.63: AUTOMATIC by default, the same way app/sitemap.ts works.
//  • If the dashboard saved a custom content/llms.txt, it is served exactly as saved.
//  • Otherwise it is built from the site's own pages (content/pages.json) at every build, so it
//    is always current: published pages only, noindex pages left out (Google Ads landing pages
//    carry noindex), grouped by section, with each page's meta description.
// The generator below is a line-for-line copy of the dashboard's lib/llms-core.ts, so the
// dashboard's "automatic" preview is exactly what this serves. Change both together.
export const dynamic = "force-static";

function readFileSafe(rel: string): string {
  try { return fs.readFileSync(path.join(process.cwd(), rel), "utf8"); } catch { return ""; }
}

type LlmsPage = {
  title?: string; path?: string; status?: string; isHome?: boolean; noindex?: boolean;
  category?: string; seoDescription?: string;
};

// BEGIN llms-core (copied into the framework route)
function buildLlmsTxt(input: { name: string; base: string; tagline?: string; pages: LlmsPage[]; hide?: (p: LlmsPage) => boolean }): string {
  const base = String(input.base || "").replace(/\/+$/, "");
  const url = (p: LlmsPage) => {
    if (p.isHome) return base + "/";
    const clean = String(p.path || "").replace(/^\/+|\/+$/g, "");
    return clean ? `${base}/${clean}/` : base + "/";
  };
  const oneLine = (s?: string) => String(s || "").replace(/\s+/g, " ").trim();
  const line = (p: LlmsPage) => {
    const title = oneLine(p.title || p.path || "Page").replace(/[[\]]/g, "");
    const desc = oneLine(p.seoDescription);
    return `- [${title}](${url(p)})${desc ? `: ${desc}` : ""}`;
  };
  const live = (input.pages || []).filter((p) => p && p.status === "published" && (p.isHome || p.path)
    && (p.isHome || (!p.noindex && !(input.hide && input.hide(p)))));
  const home = live.find((p) => p.isHome);
  const name = oneLine(input.name) || "Website";
  const blurb = oneLine(home?.seoDescription || input.tagline);
  const out: string[] = [`# ${name}`, ""];
  if (blurb) out.push(`> ${blurb}`, "");
  if (home) out.push("## Main", "", line(home), "");
  const order: string[] = [];
  const byCat = new Map<string, LlmsPage[]>();
  const seen = new Set<string>();
  for (const p of live) {
    if (p.isHome) continue;
    const u = url(p);
    if (seen.has(u)) continue;
    seen.add(u);
    const cat = oneLine(p.category) || "Pages";
    if (!byCat.has(cat)) { byCat.set(cat, []); order.push(cat); }
    byCat.get(cat)!.push(p);
  }
  for (const cat of order) {
    out.push(`## ${cat}`, "");
    for (const p of byCat.get(cat)!) out.push(line(p));
    out.push("");
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd() + "\n";
}
// END llms-core

export function GET() {
  const custom = readFileSafe("content/llms.txt");
  let body = custom.trim() ? custom : "";
  if (!body) {
    let settings: any = {};
    try { settings = JSON.parse(readFileSafe("content/settings.json") || "{}"); } catch { settings = {}; }
    let pages: LlmsPage[] = [];
    try { const d = JSON.parse(readFileSafe("content/pages.json") || "[]"); pages = Array.isArray(d) ? d : []; } catch { pages = []; }
    const s: any = site || {};
    body = buildLlmsTxt({
      name: settings.name || s.name || s.businessName || "Website",
      base: settings.siteUrl || s.siteUrl || "https://nifty-site.pages.dev",
      tagline: settings.tagline || s.tagline || "",
      pages,
    });
  }
  return new Response(body, { headers: { "content-type": "text/plain; charset=utf-8" } });
}
