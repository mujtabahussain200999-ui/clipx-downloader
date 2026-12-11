const VIDEO_EXT = /\.(mp4|webm|mov|m4v|ogv|ogg)$/i;
const VIDEO_TYPES = new Set(["video/mp4","video/webm","video/quicktime","video/ogg","video/x-m4v","application/octet-stream"]);
function platformFor(host) {
  const h = host.toLowerCase();
  if (h === "youtu.be" || h === "youtube.com" || h.endsWith(".youtube.com")) return "YouTube";
  if (h === "tiktok.com" || h.endsWith(".tiktok.com")) return "TikTok";
  if (h === "instagram.com" || h.endsWith(".instagram.com")) return "Instagram";
  if (h === "facebook.com" || h.endsWith(".facebook.com") || h === "fb.watch") return "Facebook";
  if (h === "x.com" || h.endsWith(".x.com") || h === "twitter.com" || h.endsWith(".twitter.com")) return "X";
  if (h === "vimeo.com" || h.endsWith(".vimeo.com")) return "Vimeo";
  return "Unknown";
}
function checkedUrl(raw) {
  const u = new URL(raw);
  if (!["http:","https:"].includes(u.protocol) || u.username || u.password) throw new Error("Only public HTTP/HTTPS links are allowed.");
  const h = u.hostname.toLowerCase().replace(/^\[|\]$/g,"");
  if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local") || h === "metadata.google.internal" || /^\d{1,3}(\.\d{1,3}){3}$/.test(h) || h.includes(":")) throw new Error("Local and IP-address URLs are not supported.");
  return u;
}
const json = (data, status=200) => new Response(JSON.stringify(data), {status,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store"}});
async function analyse(request, env) {
  try {
    const body = await request.json();
    const u = checkedUrl(String(body.url || "").trim());
    const platform = platformFor(u.hostname);
    const directMedia = VIDEO_EXT.test(u.pathname);
    let aiSummary = env.GEMINI_API_KEY ? "Gemini link analysis is available." : "Gemini API key is not configured. Basic platform detection is available.";
    if (env.GEMINI_API_KEY) {
      try {
        const prompt = `Classify this URL for a video-saving website. Do not claim that a video can be downloaded unless the URL itself is a direct media-file URL. Platform: ${platform}. Direct media extension: ${directMedia}. URL: ${u.href}. Reply in one short sentence describing only what is known.`;
        const gr = await fetch("https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key="+encodeURIComponent(env.GEMINI_API_KEY), {method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({contents:[{parts:[{text:prompt}]}]})});
        if (gr.ok) { const gd = await gr.json(); aiSummary = gd.candidates?.[0]?.content?.parts?.map(p=>p.text||"").join(" ").trim() || aiSummary; }
        else aiSummary = "Gemini could not analyse this link right now; basic link detection is still available.";
      } catch { aiSummary = "Gemini analysis unavailable right now; basic link detection is still available."; }
    }
    return json({ok:true,platform,directMedia,aiSummary,canTryDownload:directMedia,note:directMedia?"Direct media URL detected. The host may still block access.":"This is a social post URL, not a direct media file. Use the platform's own download option when enabled. This app does not bypass restrictions."});
  } catch(e) { return json({ok:false,error:e.message || "Could not analyse link."},400); }
}
async function download(request) {
  try {
    const incoming = new URL(request.url);
    let current = checkedUrl(incoming.searchParams.get("url") || "");
    if (!VIDEO_EXT.test(current.pathname)) return json({error:"Only direct video-file URLs are supported."},400);
    let upstream;
    for (let i=0;i<5;i++) {
      checkedUrl(current.href);
      upstream = await fetch(current.href,{redirect:"manual",headers:{"user-agent":"ClipX-Downloader/1.0"}});
      if ([301,302,303,307,308].includes(upstream.status)) {
        const loc=upstream.headers.get("location");
        if (!loc) throw new Error("Invalid redirect from video host.");
        current = checkedUrl(new URL(loc,current).href);
        continue;
      }
      break;
    }
    if (!upstream || !upstream.ok) throw new Error("Video host returned HTTP "+(upstream?.status || "error")+".");
    const type=(upstream.headers.get("content-type")||"").split(";")[0].trim().toLowerCase();
    if (!VIDEO_TYPES.has(type) && !type.startsWith("video/")) throw new Error("The host did not return a recognised video file.");
    const len=Number(upstream.headers.get("content-length")||0);
    if (len > 100*1024*1024) throw new Error("File exceeds the 100 MB download limit.");
    const filename=(current.pathname.split("/").pop()||"clipx-video.mp4").replace(/[^a-zA-Z0-9._-]/g,"_");
    const headers=new Headers({"content-type":type||"application/octet-stream","content-disposition":'attachment; filename="'+filename+'"',"x-content-type-options":"nosniff","cache-control":"no-store"});
    if (len) headers.set("content-length",String(len));
    return new Response(upstream.body,{status:200,headers});
  } catch(e) { return json({error:e.message || "Download failed."},400); }
}
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/health") return json({ok:true,geminiConfigured:Boolean(env.GEMINI_API_KEY)});
    if (url.pathname === "/api/analyze" && request.method === "POST") return analyse(request,env);
    if (url.pathname === "/api/download" && request.method === "GET") return download(request);
    return env.ASSETS.fetch(request);
  }
};
