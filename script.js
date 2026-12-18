let runtimeFrame = null;
let runtimePromise = null;

function setStatus(message) {
  document.getElementById("status").textContent = message;
}

function getRuntime() {
  if (runtimePromise) return runtimePromise;
  runtimePromise = new Promise((resolve, reject) => {
    runtimeFrame = document.createElement("iframe");
    runtimeFrame.title = "Ravion rendering runtime";
    runtimeFrame.setAttribute("aria-hidden", "true");
    runtimeFrame.tabIndex = -1;
    runtimeFrame.style.cssText = "position:fixed;left:-2000px;top:0;width:720px;height:1280px;border:0;opacity:0;pointer-events:none";
    const timeout = setTimeout(() => reject(new Error("OpenMotion runtime gagal dimuat")), 45000);
    runtimeFrame.onload = async () => {
      try {
        const win = runtimeFrame.contentWindow;
        const start = Date.now();
        while ((!win || !win.AM) && Date.now() - start < 30000) {
          await new Promise(r => setTimeout(r, 100));
        }
        if (!win?.AM) throw new Error("API OpenMotion tidak tersedia");
        await win.AM.waitReady(60000);
        clearTimeout(timeout);
        resolve(win);
      } catch (e) {
        clearTimeout(timeout);
        reject(e);
      }
    };
    runtimeFrame.onerror = () => { clearTimeout(timeout); reject(new Error("Gagal membuka runtime OpenMotion")); };
    document.body.appendChild(runtimeFrame);
    runtimeFrame.src = "/renderer/openmotion/index.html?mode=simple&simple=true";
  });
  return runtimePromise;
}

function showVideo(area, result) {
  area.innerHTML = "";
  const video = document.createElement("video");
  video.controls = true;
  video.playsInline = true;
  video.preload = "metadata";
  video.style.cssText = "width:100%;height:100%;object-fit:contain;background:#000";
  video.src = result.base64 || result.blobUrl;
  area.appendChild(video);
  return video;
}

async function generatePreview() {
  const input = document.getElementById("projectLink");
  const btn = document.getElementById("generateBtn");
  const status = document.getElementById("status");
  const text = document.getElementById("btnText");
  const area = document.querySelector(".video-area");
  const footer = document.querySelector(".video-footer");
  const url = input.value.trim();
  if (!url) { setStatus("Masukkan link project dahulu."); return; }

  btn.disabled = true;
  text.textContent = "Preparing...";
  area.innerHTML = "<p>MENYIAPKAN OPENMOTION...</p>";
  footer.children[0].textContent = "LOADING PROJECT";
  footer.children[1].textContent = "--:--";

  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" || parsed.hostname !== "alightcreative.com" || !parsed.pathname.startsWith("/am/share/")) {
      throw new Error("Gunakan link share resmi Alight Motion.");
    }
    setStatus("Memuat mesin OpenMotion...");
    text.textContent = "Loading engine...";
    const win = await getRuntime();
    await win.AM.stopDefaultLoad();
    setStatus("Mengambil XML dan media proyek...");
    text.textContent = "Loading project...";
    const state = await win.AM.loadPreset(url);

    // Capture the first rendered frame for the thumbnail.
    const canvas = win.document.getElementById("view");
    if (canvas && canvas.width && canvas.height) {
      try {
        const thumb = document.createElement("img");
        thumb.alt = "Project thumbnail";
        thumb.src = canvas.toDataURL("image/jpeg", 0.82);
        thumb.style.cssText = "width:100%;height:100%;object-fit:contain";
        area.innerHTML = "";
        area.appendChild(thumb);
      } catch {}
    }

    setStatus("Proyek dimuat. Merender video preview...");
    text.textContent = "Rendering...";
    const result = await win.AM.renderVideo({
      resolution: 480,
      fps: 24,
      quality: "low",
      onProgress(progress) {
        if (progress?.progressPct != null) {
          setStatus(`Merender video preview... ${progress.progressPct}%`);
        }
      }
    });
    if (!result?.success || (!result.base64 && !result.blobUrl)) {
      throw new Error("OpenMotion tidak menghasilkan video.");
    }
    const video = showVideo(area, result);
    const title = state?.title || "Alight Motion Project";
    const label = document.createElement("p");
    label.textContent = title;
    label.style.cssText = "color:#ddd;margin-top:10px;font-size:12px";
    area.appendChild(label);
    footer.children[0].textContent = "VIDEO PREVIEW READY";
    footer.children[1].textContent = `${Math.floor(result.durationSec || 0)}s`;
    setStatus("Video preview berhasil dibuat.");
    text.textContent = "Generate Again";
    video.addEventListener("error", () => setStatus("Video selesai dirender, tetapi gagal diputar di browser ini."), { once: true });
  } catch (error) {
    console.error("RAVION preview error:", error);
    setStatus("Preview gagal: " + (error?.message || "Kesalahan tidak diketahui"));
    area.innerHTML = "<p>PREVIEW GENERATION FAILED</p>";
    footer.children[0].textContent = "RENDER FAILED";
    footer.children[1].textContent = "--:--";
    text.textContent = "Try Again";
  } finally {
    btn.disabled = false;
  }
}
