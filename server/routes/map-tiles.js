import { HttpError } from "../http.js";

// Map pictures (tiles) for the Punch map and the Field Force route map, fetched by this server
// from OpenStreetMap and passed on to the signed-in browser.
//
// OpenStreetMap blocks map pictures ("Access blocked", 403) asked for by browsers it cannot
// identify: no site address, or a network it has flagged. Fetching them here means every request
// says who is asking (as OpenStreetMap's usage policy requires), each picture is fetched once and
// kept, and staff see the map whatever network or browser they use.
// https://operations.osmfoundation.org/policies/tiles/
const UPSTREAM = "https://tile.openstreetmap.org";
const KEEP = 3000; // pictures kept in memory (about 15 KB each: under 50 MB)
const DAY = 86400000;

export function registerMapTiles(router, app) {
  const kept = new Map(); // "z/x/y" -> { bytes, at }; oldest first
  const fetching = new Map(); // "z/x/y" -> promise, so two people asking at once fetch it once
  const site = () => (process.env.APP_URL || process.env.PUBLIC_URL || "").replace(/\/$/, "");

  async function tile(key) {
    const hit = kept.get(key);
    if (hit && Date.now() - hit.at < 7 * DAY) {
      kept.delete(key); // move to the newest end
      kept.set(key, hit);
      return hit.bytes;
    }
    if (fetching.has(key)) return fetching.get(key);
    const job = (async () => {
      const res = await (app.tileFetch ?? fetch)(`${UPSTREAM}/${key}.png`, {
        headers: {
          "User-Agent": `${app.company || "HRMS"} HR portal (${site() || "self-hosted"})`,
          ...(site() ? { Referer: `${site()}/` } : {}),
        },
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) throw new HttpError(502, `The map service answered ${res.status}.`);
      const bytes = Buffer.from(await res.arrayBuffer());
      kept.set(key, { bytes, at: Date.now() });
      while (kept.size > KEEP) kept.delete(kept.keys().next().value);
      return bytes;
    })().finally(() => fetching.delete(key));
    fetching.set(key, job);
    return job;
  }

  // Signed-in staff only (the browser sends its sign-in cookie with each picture), so this is
  // not an open relay for anyone else's maps.
  router.get("/api/map-tiles/:z/:x/:y", { any: true }, async ({ params, res, headers }) => {
    const [z, x, y] = [params.z, params.x, String(params.y).replace(/\.png$/, "")].map(Number);
    const side = 2 ** z;
    if (![z, x, y].every(Number.isInteger) || z < 0 || z > 19 || x < 0 || y < 0 || x >= side || y >= side)
      throw new HttpError(404, "No such map picture.");
    const bytes = await tile(`${z}/${x}/${y}`).catch((e) => {
      throw e instanceof HttpError ? e : new HttpError(502, "The map service did not answer.");
    });
    res.writeHead(200, { ...headers, "Content-Type": "image/png", "Cache-Control": "private, max-age=604800" });
    res.end(bytes);
  });
}
