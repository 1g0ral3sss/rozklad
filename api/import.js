import { route, requireAdmin, requireJson, getDoc, putDoc, sanitizeDoc, HttpError } from "../lib/store.js";
import { parseRozklad, DEFAULT_URL } from "../lib/rozklad.js";

export default route(["POST"], async (req) => {
  requireAdmin(req);
  requireJson(req);

  let url;
  try {
    url = new URL(String(req.body?.url || process.env.ROZKLAD_URL || DEFAULT_URL));
  } catch {
    throw new HttpError(400, "Некоректне посилання");
  }
  // SSRF guard: only the schedule host is allowed.
  if (url.protocol !== "https:" || url.hostname !== "client.rozklad.org") {
    throw new HttpError(400, "Дозволені лише посилання client.rozklad.org");
  }

  const r = await fetch(url, { signal: AbortSignal.timeout(15000), redirect: "error" });
  if (!r.ok) throw new HttpError(502, `rozklad.org відповів статусом ${r.status}`);
  const imported = parseRozklad(await r.text());

  const current = await getDoc();
  const next = sanitizeDoc({ ...current, title: imported.title || current.title, classes: imported.classes });
  return { doc: await putDoc(next) };
});
