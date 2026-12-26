/**
 * RAVION_ENGINE - Fast Proxy & Zero-Lag Preview Engine
 * Dirancang agar proses awal cepat (bukan full export) dan preview jalan mulus.
 */

class LRUCache {
  constructor(maxEntries = 120) {
    this.maxEntries = maxEntries;
    this.map = new Map();
  }

  get(key) {
    if (!this.map.has(key)) return null;
    const val = this.map.get(key);
    this.map.delete(key);
    this.map.set(key, val);
    return val;
  }

  set(key, val) {
    if (this.map.has(key)) {
      this.map.delete(key);
    } else if (this.map.size >= this.maxEntries) {
      const oldestKey = this.map.keys().next().value;
      const oldestVal = this.map.get(oldestKey);
      this.map.delete(oldestKey);
      if (oldestVal && typeof oldestVal.close === "function") {
        try { oldestVal.close(); } catch (_) {}
      }
    }
    this.map.set(key, val);
  }

  clear() {
    for (const [, val] of this.map) {
      if (val && typeof val.close === "function") {
        try { val.close(); } catch (_) {}
      }
    }
    this.map.clear();
  }
}

class RavionPreviewEngine {
  constructor(options = {}) {
    this.canvas = options.canvas || null;
    this.proxyScale = options.proxyScale ?? 0.5; // 0.5 = setengah resolusi agar GPU ringan
    this.targetFps = options.targetFps ?? 30;
    this.cacheFrames = options.cacheFrames !== false;

    this.state = {
      status: "idle", // idle | fetching | parsing | preparing_media | ready | playing | paused | error
      progress: 0,    // 0 - 100
      message: "Siap",
      error: null,
      duration: 10,   // detik (akan terupdate setelah parse preset)
      currentTime: 0,
      width: 1280,
      height: 720,
      proxyWidth: 640,
      proxyHeight: 360
    };

    this.sceneData = null;
    this.mediaAssets = new Map(); // id/url -> { bitmap, width, height }
    this.frameCache = new LRUCache(options.maxCacheEntries ?? 150);

    // Audio & Clock sync
    this.audioCtx = null;
    this.audioBuffer = null;
    this.audioSource = null;
    this.playStartCtxTime = 0;
    this.playStartMediaTime = 0;
    this.rafId = null;
    this.lastRenderedFrameKey = null;

    this._listeners = new Set();
  }

  on(eventName, cb) {
    const wrapped = (ev) => {
      if (ev.type === eventName) cb(ev.detail);
    };
    this._listeners.add({ eventName, cb, wrapped });
    window.addEventListener(`ravion:${eventName}`, wrapped);
    return () => this.off(eventName, cb);
  }

  off(eventName, cb) {
    for (const item of this._listeners) {
      if (item.eventName === eventName && item.cb === cb) {
        window.removeEventListener(`ravion:${eventName}`, item.wrapped);
        this._listeners.delete(item);
      }
    }
  }

  _emit(eventName, detail = {}) {
    window.dispatchEvent(new CustomEvent(`ravion:${eventName}`, { detail }));
  }

  _setStatus(status, progress, message, extra = {}) {
    this.state = {
      ...this.state,
      status,
      progress: Math.max(0, Math.min(100, Math.round(progress))),
      message,
      ...extra
    };
    this._emit("status", this.getStatus());
  }

  getStatus() {
    return { ...this.state };
  }

  attachCanvas(canvas) {
    this.canvas = canvas;
    this._applyProxyDimensions();
  }

  _applyProxyDimensions() {
    const pw = Math.max(160, Math.round(this.state.width * this.proxyScale));
    const ph = Math.max(120, Math.round(this.state.height * this.proxyScale));
    this.state.proxyWidth = pw;
    this.state.proxyHeight = ph;

    if (this.canvas) {
      // Buffer internal diperkecil (proxy), ukuran CSS tetap memenuhi wadah
      if (this.canvas.width !== pw) this.canvas.width = pw;
      if (this.canvas.height !== ph) this.canvas.height = ph;
    }
  }

  /**
   * Alur utama: tempel link Alight Creative -> proses cepat -> siap preview tanpa lag
   */
  async loadFromUrl(url, overrides = {}) {
    if (overrides.proxyScale) this.proxyScale = overrides.proxyScale;
    if (overrides.targetFps) this.targetFps = overrides.targetFps;

    this.pause();
    this.frameCache.clear();
    this._clearMedia();
    this.lastRenderedFrameKey = null;

    try {
      if (!url || typeof url !== "string" || !url.trim()) {
        throw new Error("Link Alight Creative tidak valid.");
      }

      // 1. Fetch data dari link (atau endpoint proxy backend kamu)
      this._setStatus("fetching", 10, "Mengambil data preset dari link...");
      const rawPayload = await this._fetchPresetPayload(url.trim());

      // 2. Parse struktur scene/XML/AMSH secara cepat
      this._setStatus("parsing", 35, "Membaca layer, keyframe, dan efek...");
      const parsed = await this._parsePresetPayload(rawPayload);
      this.sceneData = parsed;

      this.state.width = parsed.width || 1080;
      this.state.height = parsed.height || 1920;
      this.state.duration = parsed.duration || 10;
      this.state.currentTime = 0;
      this._applyProxyDimensions();

      // 3. Siapkan media dalam ukuran proxy (cepat, hindari lag GPU)
      this._setStatus("preparing_media", 60, "Menyiapkan aset & audio preview...");
      await this._prepareProxyMedia(parsed.assets || []);

      // Hubungkan scene ke preset.js jika renderer menyediakan hook
      this._bindSceneToPresetRenderer(parsed);

      // Render frame pertama agar preview langsung terlihat
      this._setStatus("preparing_media", 90, "Merender frame awal...");
      this.renderFrame(0, { draftMode: true, force: true });

      this._setStatus("ready", 100, "Preview siap dijalankan!");
      this._emit("ready", this.getStatus());
      return this.getStatus();
    } catch (err) {
      const msg = err && err.message ? err.message : "Terjadi kesalahan saat memproses link.";
      this._setStatus("error", 0, msg, { error: msg });
      this._emit("error", { error: msg });
      throw err;
    }
  }

  async _fetchPresetPayload(url) {
    // Jika backend menyuntikkan data langsung ke window, pakai itu dulu
    if (window.__RAVION_PRESET_PAYLOAD__) {
      return window.__RAVION_PRESET_PAYLOAD__;
    }

    // Jika URL berupa data/JSON/XML langsung atau endpoint API
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);

    try {
      const res = await fetch(url, { signal: controller.signal });
      if (!res.ok) {
        throw new Error(`Gagal mengambil link (HTTP ${res.status}). Pastikan link publik atau lewat proxy backend.`);
      }
      const contentType = res.headers.get("content-type") || "";
      if (contentType.includes("application/json")) {
        return await res.json();
      }
      return await res.text();
    } finally {
      clearTimeout(timer);
    }
  }

  async _parsePresetPayload(payload) {
    // Jika preset.js mengekspos parser sendiri, gunakan
    const presetGlobal = window.RAVION_PRESET || window.RavionPreset || null;
    if (presetGlobal && typeof presetGlobal.parse === "function") {
      return await presetGlobal.parse(payload);
    }

    // Fallback parser ringan untuk XML / JSON
    if (typeof payload === "object" && payload !== null) {
      return {
        width: payload.width || 1080,
        height: payload.height || 1920,
        duration: payload.duration || 10,
        assets: payload.assets || [],
        layers: payload.layers || [],
        raw: payload
      };
    }

    const text = String(payload || "");
    let width = 1080;
    let height = 1920;
    let duration = 10;
    const assets = [];

    if (text.trim().startsWith("<")) {
      const doc = new DOMParser().parseFromString(text, "text/xml");
      const sceneEl = doc.querySelector("scene");
      if (sceneEl) {
        width = Number(sceneEl.getAttribute("width")) || width;
        height = Number(sceneEl.getAttribute("height")) || height;
        const endTimeMs = Number(sceneEl.getAttribute("endTime"));
        if (endTimeMs > 0) duration = endTimeMs / 1000;
      }

      // Ambil referensi uri/src media jika ada
      doc.querySelectorAll("[uri], [src]").forEach((el, idx) => {
        const uri = el.getAttribute("uri") || el.getAttribute("src");
        if (uri && !uri.startsWith("alightgen:")) {
          assets.push({ id: el.getAttribute("id") || `asset_${idx}`, url: uri, type: "image" });
        }
      });
    }

    return { width, height, duration, assets, layers: [], raw: text };
  }

  async _prepareProxyMedia(assets) {
    if (!Array.isArray(assets) || assets.length === 0) return;

    const maxDim = Math.max(this.state.proxyWidth, this.state.proxyHeight, 512);
    const total = assets.length;

    for (let i = 0; i < total; i++) {
      const asset = assets[i];
      if (!asset || !asset.url) continue;

      const pct = 60 + Math.round(((i + 1) / total) * 25);
      this._setStatus("preparing_media", pct, `Menyiapkan media (${i + 1}/${total})...`);

      if (asset.type === "audio") {
        await this._decodeAudioAsset(asset.url);
        continue;
      }

      try {
        const res = await fetch(asset.url);
        if (!res.ok) continue;
        const blob = await res.blob();

        // Resize saat createImageBitmap agar memori GPU/RAM tetap hemat
        const bitmap = await createImageBitmap(blob, {
          resizeWidth: Math.min(maxDim, this.state.proxyWidth),
          resizeQuality: "medium"
        });

        this.mediaAssets.set(asset.id || asset.url, {
          bitmap,
          width: bitmap.width,
          height: bitmap.height
        });
      } catch (_) {
        // Lewati aset yang gagal di-fetch CORS/network agar preview tetap jalan
      }
    }
  }

  async _decodeAudioAsset(url) {
    try {
      if (!this.audioCtx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        this.audioCtx = new AudioCtx();
      }
      const res = await fetch(url);
      if (!res.ok) return;
      const arrBuf = await res.arrayBuffer();
      this.audioBuffer = await this.audioCtx.decodeAudioData(arrBuf);
      if (this.audioBuffer && this.audioBuffer.duration > 0) {
        this.state.duration = Math.max(this.state.duration, this.audioBuffer.duration);
      }
    } catch (_) {
      // Abaikan jika audio tidak tersedia
    }
  }

  _clearMedia() {
    for (const [, item] of this.mediaAssets) {
      if (item && item.bitmap && typeof item.bitmap.close === "function") {
        try { item.bitmap.close(); } catch (_) {}
      }
    }
    this.mediaAssets.clear();
    this._stopAudioSource();
    this.audioBuffer = null;
  }

  _bindSceneToPresetRenderer(parsed) {
    const presetGlobal = window.RAVION_PRESET || window.RavionPreset || null;
    if (presetGlobal && typeof presetGlobal.setScene === "function") {
      presetGlobal.setScene(parsed, {
        canvas: this.canvas,
        proxyScale: this.proxyScale,
        draftMode: true,
        mediaAssets: this.mediaAssets
      });
    }
  }

  /**
   * Kontrol Playback (Audio-Synced + Zero-Lag)
   */
  async play() {
    if (!this.sceneData) return;
    if (this.state.status === "playing") return;

    if (this.state.currentTime >= this.state.duration) {
      this.state.currentTime = 0;
    }

    if (this.audioCtx && this.audioCtx.state === "suspended") {
      try { await this.audioCtx.resume(); } catch (_) {}
    }

    this._startAudioFrom(this.state.currentTime);
    this.playStartMediaTime = this.state.currentTime;
    this.playStartCtxTime = this.audioCtx ? this.audioCtx.currentTime : performance.now() / 1000;

    this.state.status = "playing";
    this._emit("play", { currentTime: this.state.currentTime });
    this._loop();
  }

  pause() {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this._stopAudioSource();

    if (this.state.status === "playing") {
      this.state.status = "paused";
      this._emit("pause", { currentTime: this.state.currentTime });
    }
  }

  seek(timeSec) {
    const clamped = Math.max(0, Math.min(this.state.duration, Number(timeSec) || 0));
    const wasPlaying = this.state.status === "playing";

    if (wasPlaying) {
      this._stopAudioSource();
    }

    this.state.currentTime = clamped;
    this.renderFrame(clamped, { draftMode: wasPlaying, force: true });

    if (wasPlaying) {
      this._startAudioFrom(clamped);
      this.playStartMediaTime = clamped;
      this.playStartCtxTime = this.audioCtx ? this.audioCtx.currentTime : performance.now() / 1000;
    }

    this._emit("seek", { currentTime: clamped });
  }

  _startAudioFrom(offsetSec) {
    this._stopAudioSource();
    if (!this.audioCtx || !this.audioBuffer) return;

    try {
      const src = this.audioCtx.createBufferSource();
      src.buffer = this.audioBuffer;
      src.connect(this.audioCtx.destination);
      src.start(0, Math.max(0, offsetSec));
      this.audioSource = src;
    } catch (_) {}
  }

  _stopAudioSource() {
    if (this.audioSource) {
      try { this.audioSource.stop(); } catch (_) {}
      try { this.audioSource.disconnect(); } catch (_) {}
      this.audioSource = null;
    }
  }

  _loop() {
    if (this.state.status !== "playing") return;

    const nowSec = this.audioCtx ? this.audioCtx.currentTime : performance.now() / 1000;
    const elapsed = Math.max(0, nowSec - this.playStartCtxTime);
    const nextTime = this.playStartMediaTime + elapsed;

    if (nextTime >= this.state.duration) {
      this.state.currentTime = this.state.duration;
      this.renderFrame(this.state.currentTime, { draftMode: true, force: true });
      this.pause();
      this._emit("ended", { currentTime: this.state.currentTime });
      return;
    }

    // Frame skipping otomatis: loncat langsung ke waktu aktual audio/clock
    this.state.currentTime = nextTime;
    this.renderFrame(nextTime, { draftMode: true, force: false });

    this.rafId = requestAnimationFrame(() => this._loop());
  }

  /**
   * Render 1 frame pada waktu tertentu (menggunakan cache bila tersedia)
   */
  renderFrame(timeSec, opts = {}) {
    if (!this.canvas) return;
    const draftMode = opts.draftMode !== false;
    const force = Boolean(opts.force);

    const frameIndex = Math.floor(timeSec * this.targetFps);
    const cacheKey = `${frameIndex}_${draftMode ? "d" : "q"}_${this.state.proxyWidth}x${this.state.proxyHeight}`;

    if (!force && this.lastRenderedFrameKey === cacheKey) {
      return;
    }
    this.lastRenderedFrameKey = cacheKey;

    // 1. Cek LRU cache (jika sudah pernah di-bake ke ImageBitmap)
    if (this.cacheFrames) {
      const cachedBitmap = this.frameCache.get(cacheKey);
      if (cachedBitmap) {
        this._blitBitmapToCanvas(cachedBitmap);
        return;
      }
    }

    // 2. Delegasikan ke renderer preset.js jika tersedia
    const presetGlobal = window.RAVION_PRESET || window.RavionPreset || null;
    let renderedByPreset = false;

    if (presetGlobal && typeof presetGlobal.renderFrame === "function") {
      renderedByPreset = Boolean(
        presetGlobal.renderFrame({
          timeSec,
          frameIndex,
          canvas: this.canvas,
          width: this.state.proxyWidth,
          height: this.state.proxyHeight,
          proxyScale: this.proxyScale,
          draftMode, // preset.js bisa meringankan/skip efek berat saat draftMode === true
          mediaAssets: this.mediaAssets
        })
      );
    }

    // 3. Fallback visual ringan jika preset.js belum mengekspos renderFrame
    if (!renderedByPreset) {
      this._renderFallbackPreview(timeSec, draftMode);
    }

    // 4. Simpan snapshot ringan ke LRU cache saat pause/seek agar scrubbing instan
    if (this.cacheFrames && !draftMode && typeof createImageBitmap === "function") {
      createImageBitmap(this.canvas)
        .then((bmp) => this.frameCache.set(cacheKey, bmp))
        .catch(() => {});
    }
  }

  _blitBitmapToCanvas(bitmap) {
    const ctx2d = this.canvas.getContext("2d");
    if (!ctx2d) return;
    ctx2d.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx2d.drawImage(bitmap, 0, 0, this.canvas.width, this.canvas.height);
  }

  _renderFallbackPreview(timeSec, draftMode) {
    const ctx = this.canvas.getContext("2d");
    if (!ctx) return;

    const w = this.canvas.width;
    const h = this.canvas.height;
    const progress = this.state.duration > 0 ? (timeSec % this.state.duration) / this.state.duration : 0;

    ctx.fillStyle = "#0f1117";
    ctx.fillRect(0, 0, w, h);

    // Gambar media proxy pertama jika ada
    const firstMedia = this.mediaAssets.values().next().value;
    if (firstMedia && firstMedia.bitmap) {
      const scale = Math.min(w / firstMedia.width, h / firstMedia.height);
      const dw = firstMedia.width * scale;
      const dh = firstMedia.height * scale;
      ctx.drawImage(firstMedia.bitmap, (w - dw) / 2, (h - dh) / 2, dw, dh);
    }

    // Indikator timeline / animasi ringan
    const boxSize = Math.min(w, h) * 0.14;
    const x = w * 0.15 + (w * 0.7 - boxSize) * progress;
    const y = h * 0.5 - boxSize / 2 + Math.sin(timeSec * 4) * (h * 0.08);

    ctx.fillStyle = "#6c8cff";
    ctx.fillRect(x, y, boxSize, boxSize);

    ctx.fillStyle = "rgba(255,255,255,0.85)";
    ctx.font = `${Math.max(12, Math.round(w * 0.03))}px sans-serif`;
    ctx.fillText(
      `Preview ${draftMode ? "(Proxy)" : ""} | ${timeSec.toFixed(2)}s / ${this.state.duration.toFixed(2)}s`,
      16,
      28
    );
  }

  destroy() {
    this.pause();
    this.frameCache.clear();
    this._clearMedia();
    this.sceneData = null;
    this._setStatus("idle", 0, "Engine direset.");
  }
}

// Ekspor global untuk dipakai di halaman web & dihubungkan ke preset.js
const RAVION_ENGINE = new RavionPreviewEngine({
  proxyScale: 0.5,
  targetFps: 30,
  maxCacheEntries: 150
});

window.RAVION_ENGINE = RAVION_ENGINE;
window.RavionPreviewEngine = RavionPreviewEngine;
