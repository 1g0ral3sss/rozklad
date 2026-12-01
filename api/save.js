import { route, requireAdmin, requireJson, getDoc, putDoc, sanitizeDoc, HttpError } from "../lib/store.js";

export default route(["POST"], async (req) => {
  requireAdmin(req);
  requireJson(req);
  const { doc, baseUpdatedAt = null } = req.body || {};

  const current = await getDoc();
  if ((current.updatedAt ?? null) !== baseUpdatedAt) {
    throw new HttpError(409, "Розклад змінено в іншій вкладці. Оновіть сторінку, щоб не втратити чужі правки");
  }
  return { doc: await putDoc(sanitizeDoc(doc)) };
});
