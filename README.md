# ClipX Universal Downloader

## What it does
- Gemini-assisted URL analysis (Gemini API key stays on the server).
- Detects YouTube, TikTok, Instagram, Facebook, X, Vimeo and direct video-file links.
- Downloads direct public video files (MP4/WebM/MOV etc.) through the backend, subject to host permissions/CORS-independent server access.
- Does **not** extract arbitrary social-media posts or bypass private accounts, DRM, logins, or platform download restrictions.

## Run locally
1. Install Node.js 18+.
2. In this folder run `npm install`.
3. Copy `.env.example` to `.env`.
4. Put your Gemini key in `GEMINI_API_KEY`.
5. Run `npm start`.
6. Open `http://localhost:3000`.

## Blogger
The project cannot run its backend inside Blogger. Deploy this Node app to a Node-compatible host (for example Render or Railway). Then either use the deployed app URL directly, or embed its public page in a Blogger page using an iframe:
`<iframe src="https://YOUR-DEPLOYED-APP/" style="width:100%;height:900px;border:0"></iframe>`
Do not put the Gemini key in Blogger HTML.

## Deploy
Set environment variables in your hosting dashboard:
- `GEMINI_API_KEY`
- optionally `MAX_DOWNLOAD_MB=300`
- `PORT` is usually assigned by the host automatically.

## Important limitations
Gemini analyses link text/metadata; it is not a video extraction API. A social post URL is not a direct video URL. Platform downloads must use official creator-enabled download features or supported official integrations. Direct media downloads may still fail if the source host denies access, requires cookies, blocks server requests, or the URL is temporary/expired.

The download endpoint validates public HTTP(S) destinations and redirects, and caps file size. For a public production service, add authentication, rate limiting, abuse monitoring, and hosting bandwidth limits before opening it to everyone.
