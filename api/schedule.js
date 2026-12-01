import { route, getDoc } from "../lib/store.js";

// Public. Used by the site and (optionally) by the Scriptable widget.
export default route(["GET"], async (req, res) => {
  const doc = await getDoc();
  res.setHeader(
    "Cache-Control",
    req.query.fresh ? "no-store" : "public, s-maxage=30, stale-while-revalidate=300",
  );
  return doc;
});
