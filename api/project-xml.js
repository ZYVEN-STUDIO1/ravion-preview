const SHARE_HOST = "alightcreative.com";
const UPSTREAM = "https://am.zervida.my.id/api/project-xml";
const MAX_RESPONSE = 25 * 1024 * 1024;

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "GET") return res.status(405).json({ error: "Method not allowed" });
  try {
    const raw = typeof req.query?.url === "string" ? req.query.url : "";
    const share = new URL(raw);
    if (share.protocol !== "https:" || share.hostname !== SHARE_HOST || share.port ||
        !share.pathname.startsWith("/am/share/") || share.username || share.password) {
      return res.status(400).json({ error: "Link Alight Motion tidak valid" });
    }
    const target = new URL(UPSTREAM);
    target.searchParams.set("url", share.href);
    const upstream = await fetch(target, {
      redirect: "error",
      signal: AbortSignal.timeout(25000),
      headers: { "User-Agent": "RAVION-Preview/1.0", "Accept": "application/json" }
    });
    if (!upstream.ok) return res.status(502).json({ error: "Server sumber gagal mengambil XML proyek" });
    const text = await upstream.text();
    if (text.length > MAX_RESPONSE) return res.status(502).json({ error: "Data proyek terlalu besar" });
    let data;
    try { data = JSON.parse(text); } catch { return res.status(502).json({ error: "Respons XML proyek tidak valid" }); }
    if (typeof data.xml !== "string" || !data.xml.trim()) {
      return res.status(502).json({ error: data.error || "XML proyek tidak ditemukan" });
    }
    return res.status(200).json(data);
  } catch (error) {
    const timeout = error?.name === "TimeoutError";
    return res.status(502).json({ error: timeout ? "Server sumber terlalu lama merespons" : "Gagal mengambil XML proyek" });
  }
}
