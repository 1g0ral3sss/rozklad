import {
  route, isAdmin, checkPassword, issueToken, sessionCookie, redis, requireJson, HttpError, SESSION_MS,
} from "../lib/store.js";

export default route(["GET", "POST", "DELETE"], async (req, res) => {
  if (req.method === "GET") return { admin: isAdmin(req) };

  if (req.method === "DELETE") {
    res.setHeader("Set-Cookie", sessionCookie("", 0));
    return { ok: true };
  }

  requireJson(req);
  const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "unknown";
  const key = `rl:login:${ip}`;
  const tries = await redis().incr(key);
  if (tries === 1) await redis().expire(key, 900);
  if (tries > 10) throw new HttpError(429, "Забагато спроб. Спробуйте за 15 хвилин");

  if (!checkPassword(req.body?.password)) throw new HttpError(401, "Невірний пароль");
  await redis().del(key);
  res.setHeader("Set-Cookie", sessionCookie(issueToken(), SESSION_MS / 1000));
  return { admin: true };
});
