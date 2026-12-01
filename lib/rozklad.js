import { HttpError } from "./store.js";

export const DEFAULT_URL = "https://client.rozklad.org/files/rozklad/rr/r_1563.html";

const unique = (a) => [...new Set(a)];

/** Turns the page of client.rozklad.org into { title, classes } for sanitizeDoc(). */
export function parseRozklad(html) {
  const marker = "var data = ";
  const start = html.indexOf(marker);
  if (start < 0) throw new HttpError(502, "На сторінці немає блоку data: формат rozklad.org змінився");
  const end = html.indexOf("</script>", start);
  let data;
  try {
    data = JSON.parse(html.slice(start + marker.length, end).trim().replace(/;\s*$/, ""));
  } catch {
    throw new HttpError(502, "Не вдалося розібрати дані rozklad.org");
  }

  let title = "";
  const t = /var zaklad_name = ("(?:[^"\\]|\\.)*")/.exec(html);
  if (t) try { title = JSON.parse(t[1]).trim(); } catch { /* optional */ }

  const order = data.classes_sort?.length ? data.classes_sort : Object.keys(data.classes || {});
  const classes = [];

  for (const id of order) {
    const c = data.classes?.[id];
    if (!c) continue;
    const days = {};
    for (const [d, units] of Object.entries(c.roz || {})) {
      const lessons = [];
      for (const [u, lines] of Object.entries(units)) {
        for (const line of lines) {
          const nums = line.nums || [];
          const rooms = unique(
            nums.map((n) => (n.a > 0 ? data.auds?.[n.a] : null)).filter(Boolean).map((r) => String(r).trim()),
          );
          const teachers = unique(
            nums
              .map((n) => data.teachers?.[n.t]?.name)
              .filter((name) => name && !/^вакан/i.test(name))
              .map((name) => String(name).trim()),
          );
          lessons.push({
            n: Number(u),
            name: String(data.predms?.[line.p] ?? "").trim(),
            rooms,
            teachers,
            week: Number(line.pn) || 0, // 0 = щотижня, 1 = A, 2 = B
            g: Number(line.g) || 0,
          });
        }
      }
      if (lessons.length) days[d] = lessons;
    }
    classes.push({ name: String(c.name).trim(), days });
  }
  if (!classes.length) throw new HttpError(502, "У даних rozklad.org немає класів");
  return { title, classes };
}
