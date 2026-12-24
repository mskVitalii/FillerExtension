/**
 * What makes two links the same posting. FillerAgent's duplicate check uses it, and both apps derive the id an
 * application has on Filler Cloud from it (`features/cloud/usage-id.ts`): a change here gives postings new ids there, so
 * one already counted could be counted again by the other app.
 */

/** Query parameters that only track where a click came from — never part of what the posting is. */
const TRACKING_PARAM =
  /^(utm_\w+|gclid|gbraid|wbraid|fbclid|msclkid|mc_[ce]id|_hs\w+|ref|refid|referrer|referer|src|source|trk|trkinfo|trackingid|tracking_id|campaign|lever-source|lever-via|gh_src|icid|ref_src|rx_\w+|clickid|click_id|ccuid|adjust_t)$/i;

/**
 * The URL reduced to what identifies the posting: no scheme, no `www.`, host in lower case, no
 * trailing slash, no fragment, no tracking parameters, the remaining parameters sorted. Not a URL
 * any more — only for comparing. A string that isn't a URL comes back trimmed and lower-cased.
 */
export function normalizeUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return raw.trim().toLowerCase();
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  const board = boardPostingKey(host, url);
  if (board) return board;
  const pathname = url.pathname.replace(/\/+$/, "") || "";
  const params = [...url.searchParams.entries()].filter(([k]) => !TRACKING_PARAM.test(k)).sort(([a], [b]) => a.localeCompare(b));
  const query = params.length ? `?${params.map(([k, v]) => `${k}=${v}`).join("&")}` : "";
  const port = url.port && url.port !== "80" && url.port !== "443" ? `:${url.port}` : "";
  return `${host}${port}${pathname}${query}`;
}

/**
 * Job boards whose links for one posting differ in more than tracking parameters: the posting's own
 * id is the key. Adzuna's `/land/ad/<id>?se=…&v=…` (a new `se`/`v` per search) and `/details/<id>`;
 * Talent.com's `/view?id=` and `/redirect?id=` (with `puid`, `pid`, `clickid` per click); StepStone's
 * `stellenangebote--<slug>--<id>-inline.html` (the slug varies); XING's `/jobs/[apply/]<slug>-<id>`.
 */
function boardPostingKey(host: string, url: URL): string | null {
  const adzuna = /^(?:[a-z]{2}\.)?(adzuna\.[a-z.]+)$/.exec(host);
  const adzunaId = adzuna && /^\/(?:land\/ad|details)\/(\d+)\/?$/i.exec(url.pathname);
  if (adzunaId) return `${adzuna![1]}/ad/${adzunaId[1]}`;
  if (/(^|\.)talent\.com$/.test(host) && /^\/(?:[a-z]{2}\/)?(?:view|redirect)\/?$/i.test(url.pathname)) {
    const id = url.searchParams.get("id");
    if (id && /^\d+$/.test(id)) return `${host}/view?id=${id}`;
  }
  const stepstone = /^stepstone\.[a-z.]+$/.test(host) && /--(\d{5,})-inline\.html$/i.exec(url.pathname);
  if (stepstone) return `${host}/stellenangebote--${stepstone[1]}`;
  const xing = host === "xing.com" && /^\/jobs\/(?:apply\/|custom-apply\/)?[^/]*-(\d{6,})\/?$/i.exec(url.pathname);
  if (xing) return `${host}/jobs/${xing[1]}`;
  return null;
}
