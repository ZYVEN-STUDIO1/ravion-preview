
const ALLOWED_HOST = "alightcreative.com";
const MAX_HTML = 1500000;

function getMeta(html, key) {
  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const patterns = [
    new RegExp(`<meta[^>]+property=["']${escaped}["'][^>]+content=["']([^"']*)["']`, "i"),
    new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+property=["']${escaped}["']`, "i")
  ];

  for (const pattern of patterns) {
    const match = html.match(pattern);
    if (match) return match[1];
  }
  return null;
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");

  if (req.method !== "POST") {
    return res.status(405).json({
      success: false,
      message: "Method not allowed"
    });
  }

  try {
    const { url } = req.body || {};
    const parsed = new URL(url);

    if (
      parsed.protocol !== "https:" ||
      parsed.hostname !== ALLOWED_HOST ||
      parsed.port ||
      !parsed.pathname.startsWith("/am/share/") ||
      parsed.username ||
      parsed.password
    ) {
      return res.status(400).json({
        success: false,
        message: "Link Alight Motion tidak valid"
      });
    }

    const response = await fetch(parsed.href, {
      redirect: "error",
      signal: AbortSignal.timeout(10000),
      headers: {
        "User-Agent": "RAVION-Preview/1.0",
        "Accept": "text/html"
      }
    });

    if (!response.ok) {
      throw new Error("Halaman project tidak dapat diakses");
    }

    const type = response.headers.get("content-type") || "";
    if (!type.includes("text/html")) {
      throw new Error("Sumber bukan halaman HTML");
    }

    const length = Number(response.headers.get("content-length") || 0);
    if (length > MAX_HTML) {
      throw new Error("Halaman terlalu besar");
    }

    const html = await response.text();

    if (html.length > MAX_HTML) {
      throw new Error("Halaman terlalu besar");
    }

    const title =
      getMeta(html, "og:title") ||
      html.match(/<title[^>]*>(.*?)<\/title>/is)?.[1] ||
      "Alight Motion Project";

    const description =
      getMeta(html, "og:description") || "";

    const image = getMeta(html, "og:image");
    let thumbnail = null;

    if (image) {
      try {
        const imageUrl = new URL(image, parsed.origin);
        if (imageUrl.protocol === "https:") {
          thumbnail = imageUrl.href;
        }
      } catch {}
    }

    return res.status(200).json({
      success: true,
      status: "extracted",
      project: {
        title: title.replace(/<[^>]*>/g, "").trim(),
        description,
        thumbnail,
        source: parsed.href
      },
      message: "Metadata project berhasil dibaca"
    });

  } catch (error) {
    return res.status(502).json({
      success: false,
      status: "extraction_failed",
      message: error.name === "TimeoutError"
        ? "Server Alight Motion terlalu lama merespons"
        : "Gagal membaca metadata project"
    });
  }
}
