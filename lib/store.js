import crypto from "node:crypto";
import { Redis } from "@upstash/redis";

export const SESSION_MS = 12 * 3600 * 1000;
const KEY = "schedule:v1";

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/* ---------- storage ---------- */

let client;
export function redis() {
  if (!client) {
    const url = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
    const token = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
    if (!url || !token) throw new HttpError(500, "Не підключено Upstash Redis: немає змінних середовища");
    client = new Redis({ url, token });
  }
  return client;
}

export const DEFAULT_BELLS = {
  1: ["08:30", "09:15"], 2: ["09:25", "10:10"], 3: ["10:20", "11:05"],
  4: ["11:25", "12:10"], 5: ["12:30", "13:15"], 6: ["13:25", "14:10"],
  7: ["14:20", "15:05"], 8: ["15:15", "16:00"], 9: ["16:10", "16:55"],
};

export const emptyDoc = () => ({
  version: 1,
  title: "Розклад",
  updatedAt: null,
  weekAParity: "odd",
  bells: DEFAULT_BELLS,
  classes: [],
});

export async function getDoc() {
  return (await redis().get(KEY)) ?? emptyDoc();
}

export async function putDoc(doc) {
  doc.updatedAt = new Date().toISOString();
  await redis().set(KEY, doc);
  return doc;
}

/* ---------- validation: rebuilds the doc from a whitelist ---------- */

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const str = (v, max) => String(v ?? "").trim().slice(0, max);
const strList = (v, items, len) =>
  (Array.isArray(v) ? v : []).map((x) => str(x, len)).filter(Boolean).slice(0, items);

function cleanLesson(l) {
  const n = Number(l?.n);
  const name = str(l?.name, 80);
  if (!name) return null; // blank rows are dropped
  if (!Number.isInteger(n) || n < 1 || n > 12) throw new HttpError(400, `Урок «${name}»: номер має бути від 1 до 12`);
  const week = Number(l.week);
  return {
    n,
    name,
    rooms: strList(l.rooms, 4, 30),
    teachers: strList(l.teachers, 3, 60),
    week: week === 1 || week === 2 ? week : 0,
    g: Math.min(9, Math.max(0, Number(l.g) | 0)),
  };
}

export function sanitizeDoc(input) {
  if (!input || typeof input !== "object") throw new HttpError(400, "Некоректні дані");

  const bells = {};
  for (let n = 1; n <= 12; n++) {
    const b = input.bells?.[n];
    if (Array.isArray(b) && TIME.test(b[0]) && TIME.test(b[1])) {
      if (b[0] >= b[1]) throw new HttpError(400, `Дзвінок ${n}: початок має бути раніше за кінець`);
      bells[n] = [b[0], b[1]];
    }
  }
  if (!Object.keys(bells).length) throw new HttpError(400, "Потрібен хоча б один дзвінок");

  const seen = new Set();
  const classes = (Array.isArray(input.classes) ? input.classes : []).slice(0, 100).map((c) => {
    const name = str(c?.name, 20);
    if (!name || seen.has(name)) throw new HttpError(400, `Клас «${name || "без назви"}» порожній або повторюється`);
    seen.add(name);
    const days = {};
    for (let d = 1; d <= 6; d++) {
      const list = Array.isArray(c.days?.[d]) ? c.days[d].slice(0, 30) : [];
      const lessons = list.map(cleanLesson).filter(Boolean).sort((a, b) => a.n - b.n || a.g - b.g);
      if (lessons.length) days[d] = lessons;
    }
    return { name, days };
  });

  const doc = {
    version: 1,
    title: str(input.title, 100) || "Розклад",
    updatedAt: null,
    weekAParity: input.weekAParity === "even" ? "even" : "odd",
    bells,
    classes,
  };
  if (JSON.stringify(doc).length > 900_000) throw new HttpError(413, "Розклад завеликий");
  return doc;
}

/* ---------- auth: signed cookie, no server-side session ---------- */

const sha = (s) => crypto.createHash("sha256").update(String(s ?? "")).digest();

export function checkPassword(input) {
  const real = process.env.ADMIN_PASSWORD;
  if (!real) throw new HttpError(500, "Не задано ADMIN_PASSWORD");
  return crypto.timingSafeEqual(sha(input), sha(real));
}

function secret() {
  const s = process.env.ADMIN_SECRET;
  if (!s || s.length < 16) throw new HttpError(500, "Не задано ADMIN_SECRET (мінімум 16 символів)");
  return s;
}

export function issueToken() {
  const body = Buffer.from(JSON.stringify({ exp: Date.now() + SESSION_MS })).toString("base64url");
  const sig = crypto.createHmac("sha256", secret()).update(body).digest("base64url");
  return `${body}.${sig}`;
}

export function isAdmin(req) {
  const m = /(?:^|;\s*)adm=([^;]+)/.exec(req.headers.cookie || "");
  if (!m) return false;
  const [body, sig] = m[1].split(".");
  if (!body || !sig) return false;
  const expected = crypto.createHmac("sha256", secret()).update(body).digest();
  const given = Buffer.from(sig, "base64url");
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return false;
  try {
    return JSON.parse(Buffer.from(body, "base64url").toString()).exp > Date.now();
  } catch {
    return false;
  }
}

export const sessionCookie = (token, maxAgeSec) =>
  `adm=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAgeSec}`;

export function requireAdmin(req) {
  if (!isAdmin(req)) throw new HttpError(401, "Потрібен вхід");
}

// A cross-site form cannot send application/json without a CORS preflight.
export function requireJson(req) {
  if (!String(req.headers["content-type"] || "").startsWith("application/json")) {
    throw new HttpError(415, "Очікується application/json");
  }
}

/* ---------- handler wrapper ---------- */

export function route(methods, fn) {
  return async (req, res) => {
    try {
      res.setHeader("Cache-Control", "no-store");
      if (!methods.includes(req.method)) {
        res.setHeader("Allow", methods.join(", "));
        throw new HttpError(405, "Метод не підтримується");
      }
      const out = await fn(req, res);
      res.status(200).json(out ?? { ok: true });
    } catch (e) {
      const known = e instanceof HttpError;
      if (!known) console.error(e);
      res.status(known ? e.status : 500).json({ error: known ? e.message : "Внутрішня помилка сервера" });
    }
  };
}
