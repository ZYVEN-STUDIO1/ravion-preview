const RAVION_CONFIG = {
  runtimeUrl: "/renderer/openmotion/index.html?mode=ravion",
  runtimeTimeout: 60000,
  render: { resolution: 480, fps: 24, quality: "low" }
};

let runtimeFrame = null;
let runtimePromise = null;
let currentVideoUrl = null;

const $ = (selector) => document.querySelector(selector);

function setStatus(message, state = "idle") {
  const status = $("#status");
  const text = $("#statusText");
  if (text) text.textContent = message;
  if (status) status.dataset.state = state;
}

function setBusy(isBusy, label = "Preparing...") {
  const button = $("#generateBtn");
  const text = $("#btnText");
  if (button) button.disabled = isBusy;
  if (text) text.textContent = isBusy ? label : "Generate Preview";
}

function validateShareUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Tautan tidak valid. Periksa kembali link proyek.");
  }

  const validHost =
    url.hostname === "alightcreative.com" ||
    url.hostname === "www.alightcreative.com";

  if (
    url.protocol !== "https:" ||
    !validHost ||
    !url.pathname.startsWith("/am/share/")
  ) {
    throw new Error("Gunakan tautan share resmi Alight Motion.");
  }

  return url.href;
}

function removeRuntime() {
  if (runtimeFrame) runtimeFrame.remove();
  runtimeFrame = null;
  runtimePromise = null;
}

function getRuntime() {
  if (runtimePromise) return runtimePromise;

  runtimePromise = new Promise((resolve, reject) => {
    const frame = document.createElement("iframe");
    runtimeFrame = frame;

    frame.title = "Ravion preview engine";
    frame.setAttribute("aria-hidden", "true");
    frame.tabIndex = -1;
    frame.className = "runtime-frame";

    let settled = false;

    const timeoutId = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error("Mesin preview terlalu lama dimuat. Coba lagi."));
    }, RAVION_CONFIG.runtimeTimeout);

    frame.onload = async () => {
      try {
        const win = frame.contentWindow;
        const started = Date.now();

        while (
          (!win || !win.AM) &&
          Date.now() - started < RAVION_CONFIG.runtimeTimeout
        ) {
          await new Promise((resolveWait) =>
            setTimeout(resolveWait, 100)
          );
        }

        if (!win?.AM) {
          throw new Error("API OpenMotion tidak ditemukan.");
        }

        await win.AM.waitReady(RAVION_CONFIG.runtimeTimeout);

        if (settled) return;

        settled = true;
        clearTimeout(timeoutId);
        resolve(win);
      } catch (error) {
        if (settled) return;

        settled = true;
        clearTimeout(timeoutId);
        reject(error);
      }
    };

    frame.onerror = () => {
      if (settled) return;

      settled = true;
      clearTimeout(timeoutId);
      reject(new Error("Gagal membuka mesin OpenMotion."));
    };

    document.body.appendChild(frame);
    frame.src = RAVION_CONFIG.runtimeUrl;
  });

  return runtimePromise;
}

function resetResults() {
  const thumb = $("#thumbnailArea");
  const video = $("#videoArea");

  currentVideoUrl = null;

  thumb.innerHTML =
    '<div class="placeholder-mark">R</div><p>Menyiapkan thumbnail...</p>';

  video.innerHTML =
    '<div class="loading-ring" aria-hidden="true"></div><p>Menyiapkan video preview...</p>';

  $("#projectTitle").textContent = "LOADING PROJECT";
  $("#renderState").textContent = "LOADING PROJECT";
  $("#videoDuration").textContent = "--:--";
}

function captureThumbnail(runtimeWindow) {
  const target = $("#thumbnailArea");
  const canvas = runtimeWindow.document.getElementById("view");

  if (!canvas || !canvas.width || !canvas.height) {
    target.innerHTML =
      '<div class="placeholder-mark">R</div><p>Thumbnail tidak tersedia</p>';
    return false;
  }

  try {
    const image = document.createElement("img");
    image.alt = "Thumbnail proyek Alight Motion";
    image.src = canvas.toDataURL("image/jpeg", 0.86);

    target.replaceChildren(image);
    return true;
  } catch (error) {
    console.warn("Ravion: thumbnail tidak dapat diambil", error);

    target.innerHTML =
      '<div class="placeholder-mark">R</div><p>Thumbnail tidak dapat diambil dari canvas</p>';

    return false;
  }
}

function formatDuration(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const minutes = Math.floor(total / 60);
  const remainder = total % 60;

  return `${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`;
}

function attachVideo(result) {
  const area = $("#videoArea");
  const video = document.createElement("video");

  video.controls = true;
  video.playsInline = true;
  video.preload = "metadata";
  video.setAttribute("aria-label", "Video preview proyek");

  const blobUrl = result.blobUrl || null;
  const base64 =
    typeof result.base64 === "string" ? result.base64 : null;

  if (!blobUrl && !base64) {
    throw new Error("Hasil render tidak berisi video.");
  }

  currentVideoUrl = blobUrl || base64;
  video.src = currentVideoUrl;

  video.addEventListener(
    "error",
    () => {
      if (base64 && video.src !== base64) {
        video.src = base64;
      } else {
        setStatus(
          "Video selesai dirender, tetapi browser gagal memutarnya.",
          "error"
        );
      }
    },
    { once: true }
  );

  area.replaceChildren(video);
}

async function generatePreview(event) {
  event?.preventDefault();

  const input = $("#projectLink");
  let shareUrl;

  try {
    shareUrl = validateShareUrl(input.value.trim());
  } catch (error) {
    setStatus(error.message, "error");
    input.focus();
    return;
  }

  setBusy(true, "Preparing...");
  resetResults();

  try {
    setStatus("Memuat mesin preview OpenMotion...", "loading");
    setBusy(true, "Loading engine...");

    const win = await getRuntime();

    setStatus("Mengambil data proyek dan media...", "loading");
    setBusy(true, "Loading project...");

    await win.AM.stopDefaultLoad();

    const projectState = await win.AM.loadPreset(shareUrl);

    await win.AM.waitReady(60000);

    await new Promise((resolve) =>
      requestAnimationFrame(() =>
        requestAnimationFrame(resolve)
      )
    );

    captureThumbnail(win);

    const projectTitle =
      projectState?.title ||
      win.AM.getState()?.title ||
      "Alight Motion Project";

    $("#projectTitle").textContent = projectTitle;

    setStatus(
      "Proyek berhasil dimuat. Merender video preview...",
      "loading"
    );

    setBusy(true, "Rendering video...");

    const result = await win.AM.renderVideo({
      ...RAVION_CONFIG.render,

      onProgress(progress) {
        const percent = Number(progress?.progressPct);

        if (Number.isFinite(percent) && percent > 0) {
          setStatus(
            `Merender video preview... ${Math.min(100, Math.round(percent))}%`,
            "loading"
          );
        }
      }
    });

    if (!result?.success) {
      throw new Error("OpenMotion gagal menghasilkan video preview.");
    }

    attachVideo(result);

    $("#renderState").textContent = "VIDEO PREVIEW READY";
    $("#videoDuration").textContent =
      formatDuration(result.durationSec);

    setStatus(
      "Preview berhasil dibuat. Video siap diputar.",
      "success"
    );

    setBusy(false);

  } catch (error) {
    console.error("RAVION preview error:", error);

    setStatus(
      `Preview gagal: ${error?.message || "Kesalahan tidak diketahui"}`,
      "error"
    );

    $("#thumbnailArea").innerHTML =
      '<div class="placeholder-mark">!</div><p>Preview gagal dibuat</p>';

    $("#videoArea").innerHTML =
      '<div class="play-icon disabled">!</div><p>VIDEO PREVIEW FAILED</p>';

    $("#projectTitle").textContent = "PROJECT NOT LOADED";
    $("#renderState").textContent = "RENDER FAILED";
    $("#videoDuration").textContent = "--:--";

    setBusy(false);

    if (!runtimeFrame?.contentWindow?.AM) {
      removeRuntime();
    }
  }
}

document.addEventListener("DOMContentLoaded", () => {
  const form = $("#previewForm");

  form?.addEventListener("submit", generatePreview);
});
