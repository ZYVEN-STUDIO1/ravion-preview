
export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  if (req.method !== "POST") {
    return res.status(405).json({
      success: false,
      message: "Method not allowed"
    });
  }

  try {
    const { url } = req.body || {};

    if (!url) {
      return res.status(400).json({
        success: false,
        message: "Link project wajib diisi"
      });
    }

    const parsed = new URL(url);

    if (
      parsed.protocol !== "https:" ||
      parsed.hostname !== "alightcreative.com"
    ) {
      return res.status(400).json({
        success: false,
        message: "Link Alight Motion tidak valid"
      });
    }

    if (!parsed.pathname.startsWith("/am/share/")) {
      return res.status(400).json({
        success: false,
        message: "Format share link tidak sesuai"
      });
    }

    return res.status(200).json({
      success: true,
      status: "link_valid",
      message: "Link berhasil diperiksa",
      projectUrl: parsed.href
    });

  } catch (error) {
    return res.status(500).json({
      success: false,
      message: "Terjadi kesalahan server"
    });
  }
      }
