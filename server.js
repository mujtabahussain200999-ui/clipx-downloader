import express from "express";
import dotenv from "dotenv";
import dns from "node:dns/promises";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

dotenv.config();
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.use(express.json({ limit: "1mb" }));
app.use(express.static(path.join(__dirname, "public")));

const PORT = process.env.PORT || 3000;
const GEMINI_API_KEY = process.env.GEMINI_API_KEY || "";
const MAX_BYTES = Number(process.env.MAX_DOWNLOAD_MB || 300) * 1024 * 1024;
const VIDEO_TYPES = new Set([
  "video/mp4", "video/webm", "video/quicktime", "video/ogg",
  "video/x-m4v", "application/octet-stream"
]);

function privateIPv4(ip) {
  const p = ip.split(".").map(Number);
  if (p.length !== 4 || p.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  return p[0] === 10 || p[0] === 127 || p[0] === 0 ||
    (p[0] === 169 && p[1] === 254) ||
    (p[0] === 172 && p[1] >= 16 && p[1] <= 31) ||
    (p[0] === 192 && p[1] === 168) || p[0] >= 224;
}
function privateIPv6(ip) {
  const x = ip.toLowerCase();
  return x === "::1" || x === "::" || x.startsWith("fe80:") ||
    x.startsWith("fc") || x.startsWith("fd") || x.startsWith("ff");
}
async function assertPublicHttpUrl(raw) {
  const u = new URL(raw);
  if (!["http:", "https:"].includes(u.protocol)) throw new Error("Only HTTP/HTTPS links are allowed.");
  if (u.username || u.password) throw new Error("URLs containing credentials are not allowed.");
  const host = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local")) {
    throw new Error("Local network URLs are not allowed.");
  }
  if (net.isIP(host)) {
    if ((net.isIP(host) === 4 && privateIPv4(host)) || (net.isIP(host) === 6 && privateIPv6(host))) {
      throw new Error("Private network addresses are not allowed.");
    }
  } else {
    const records = await dns.lookup(host, { all: true });
    if (!records.length || records.some(r => (net.isIP(r.address) === 4 && privateIPv4(r.address)) ||
      (net.isIP(r.address) === 6 && privateIPv6(r.address)))) {
      throw new Error("This host does not resolve to a public address.");
    }
  }
  return u;
}

function platformFor(hostname) {
  const h = hostname.toLowerCase();
  if (h === "youtu.be" || h.endsWith("youtube.com")) return "YouTube";
  if (h === "tiktok.com" || h.endsWith(".tiktok.com")) return "TikTok";
  if (h === "instagram.com" || h.endsWith(".instagram.com")) return "Instagram";
  if (h === "facebook.com" || h.endsWith(".facebook.com") || h === "fb.watch") return "Facebook";
  if (h === "x.com" || h.endsWith(".x.com") || h === "twitter.com" || h.endsWith(".twitter.com")) return "X";
  if (h === "vimeo.com" || h.endsWith(".vimeo.com")) return "Vimeo";
  return "Unknown";
}

app.get("/api/health", (_req, res) => res.json({ ok: true, geminiConfigured: Boolean(GEMINI_API_KEY) }));

app.post("/api/analyze", async (req, res) => {
  try {
    const raw = String(req.body?.url || "").trim();
    const u = await assertPublicHttpUrl(raw);
    const platform = platformFor(u.hostname);
    const directExtension = /\.(mp4|webm|mov|m4v|ogv|ogg)$/i.test(u.pathname);
    let aiSummary = "Link checked.";
    if (GEMINI_API_KEY) {
      const prompt = `Classify this URL for a video-saving website. Do not claim that a video can be downloaded unless the URL itself is a direct media-file URL. Platform: ${platform}. Direct media extension: ${directExtension}. URL: ${u.href}. Reply in one short sentence describing only what is known.`;
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] })
      });
      if (r.ok) {
        const data = await r.json();
        aiSummary = data.candidates?.[0]?.content?.parts?.map(p => p.text || "").join(" ").trim() || aiSummary;
      } else {
        aiSummary = "Gemini could not analyse this link right now; basic link detection is still available.";
      }
    } else {
      aiSummary = "Gemini API key is not configured yet. Basic platform detection is available.";
    }
    res.json({
      ok: true, platform, directMedia: directExtension, aiSummary,
      canTryDownload: directExtension,
      note: directExtension
        ? "Direct media URL detected. The server can try to fetch it; the host may still block access."
        : "This is a social post URL, not a direct media file. Use the platform's own download option when enabled. This app does not bypass restrictions."
    });
  } catch (e) {
    res.status(400).json({ ok: false, error: e.message || "Could not analyse link." });
  }
});

app.get("/api/download", async (req, res) => {
  let upstream;
  try {
    const u = await assertPublicHttpUrl(String(req.query.url || ""));
    if (!/\.(mp4|webm|mov|m4v|ogv|ogg)$/i.test(u.pathname)) {
      return res.status(400).json({ error: "Only direct video-file URLs are supported by this download endpoint." });
    }
    // Redirects are followed manually so every destination can be checked.
    let current = u;
    for (let i = 0; i < 5; i++) {
      await assertPublicHttpUrl(current.href);
      upstream = await fetch(current, { redirect: "manual", headers: { "User-Agent": "ClipX-Downloader/1.0" } });
      if ([301, 302, 303, 307, 308].includes(upstream.status)) {
        const location = upstream.headers.get("location");
        if (!location) throw new Error("The host returned an invalid redirect.");
        current = new URL(location, current);
        continue;
      }
      break;
    }
    if (!upstream || !upstream.ok) throw new Error(`Video host returned HTTP ${upstream?.status || "error"}.`);
    const type = (upstream.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    if (!VIDEO_TYPES.has(type) && !type.startsWith("video/")) throw new Error("The host did not return a recognised video file.");
    const length = Number(upstream.headers.get("content-length") || 0);
    if (length > MAX_BYTES) throw new Error(`File exceeds the ${Math.round(MAX_BYTES / 1024 / 1024)} MB server limit.`);
    const filename = path.basename(new URL(req.query.url).pathname).replace(/[^a-zA-Z0-9._-]/g, "_") || "clipx-video.mp4";
    res.setHeader("Content-Type", type || "application/octet-stream");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (length) res.setHeader("Content-Length", String(length));
    let bytes = 0;
    const reader = upstream.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_BYTES) {
        await reader.cancel();
        if (!res.headersSent) res.status(413);
        res.end("File exceeds server size limit.");
        return;
      }
      if (!res.write(Buffer.from(value))) await new Promise(resolve => res.once("drain", resolve));
    }
    res.end();
  } catch (e) {
    if (!res.headersSent) res.status(400).json({ error: e.message || "Download failed." });
    else res.end();
  }
});

app.get("*", (_req, res) => res.sendFile(path.join(__dirname, "public", "index.html")));
app.listen(PORT, () => console.log(`ClipX running on port ${PORT}`));
