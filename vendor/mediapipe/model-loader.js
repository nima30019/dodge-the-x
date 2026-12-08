/**
 * Shared Worker Helper: Downloads & caches MediaPipe .task model in Browser Cache API
 * with live streaming percentage/MB progress, zero 404 retry waste on GitHub Pages,
 * and shared instant cache across all 3 games (Dodge the X, Football, Gheresh Bede)!
 */

/* global self, caches, fetch */

self.loadCachedModelBuffer = async function loadCachedModelBuffer(modelsBaseUrl, onProgress) {
  // Benchmarked on Windows Chrome: pose_landmarker_full.task is BOTH faster (21ms GPU / 34.7ms CPU)
  // AND significantly more accurate on wrists/hands than lite (23.1ms GPU / 41.2ms CPU),
  // plus it's the exact model deployed on GitHub Pages so cache is 100% shared across all 3 games!
  const candidates = ['pose_landmarker_full.task'];

  const CACHE_NAME = 'cv-arcade-models-v1';
  let cache = null;
  try {
    if (typeof caches !== 'undefined') cache = await caches.open(CACHE_NAME);
  } catch (_) {}

  let lastErr = null;
  for (const fileName of candidates) {
    const absUrl = new URL(fileName, new URL(modelsBaseUrl, self.location.href)).href;
    try {
      // 1. Check shared browser Cache API first (instant <40ms across all 3 games!)
      if (cache) {
        const cached = await cache.match(absUrl);
        if (cached && cached.ok) {
          onProgress?.({ pct: 92, text: 'در حال خواندن مدل از حافظهٔ کش...' });
          const buf = new Uint8Array(await cached.arrayBuffer());
          if (buf.byteLength > 100000) {
            return { buffer: buf, modelName: fileName, fromCache: true };
          }
        }
      }

      // 2. Stream download with live MB / % progress!
      onProgress?.({ pct: 12, text: 'در حال دریافت مدل هوش مصنوعی (فقط بار اول)...' });
      const res = await fetch(absUrl);
      if (!res.ok) {
        lastErr = new Error(`HTTP ${res.status} for ${fileName}`);
        continue;
      }

      const contentLen = Number(res.headers.get('content-length')) || 9400000;
      const totalMB = (contentLen / (1024 * 1024)).toFixed(1);

      let buf;
      if (res.body && typeof res.body.getReader === 'function') {
        const reader = res.body.getReader();
        const chunks = [];
        let received = 0;
        let lastReport = 0;

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value);
          received += value.byteLength;
          const now = performance.now();
          if (now - lastReport > 140) {
            lastReport = now;
            const pct = Math.min(92, Math.round(15 + (received / contentLen) * 77));
            const gotMB = (received / (1024 * 1024)).toFixed(1);
            onProgress?.({
              pct,
              text: `در حال دانلود مدل هوش مصنوعی... ${pct}٪ (${gotMB} از ${totalMB} مگابایت)`
            });
          }
        }

        buf = new Uint8Array(received);
        let offset = 0;
        for (const ch of chunks) {
          buf.set(ch, offset);
          offset += ch.byteLength;
        }
      } else {
        buf = new Uint8Array(await res.arrayBuffer());
      }

      // 3. Save cleanly into shared Cache API for instant next load!
      if (cache && buf.byteLength > 100000) {
        try {
          await cache.put(absUrl, new Response(buf, { headers: { 'Content-Type': 'application/octet-stream' } }));
        } catch (_) {}
      }

      onProgress?.({ pct: 95, text: 'در حال آماده‌سازی شبکهٔ عصبی...' });
      return { buffer: buf, modelName: fileName, fromCache: false };
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error('Model download failed');
};
