/* The desktop app's download page, on this server: a server that releases its own desktop app (a fork's, built to
   open that server) serves it, and any other sends it on to doop.design's (server/http/routes/desktopDownloads.ts). */
export const DOWNLOAD_URL = '/download'
/* doop.design's own site: absolute on purpose, since a self-hosted server has no marketing site. */
/* `?site` makes the server answer `/` with the website even for a signed-in
   visitor, who would otherwise land back on the dashboard (server/marketing.ts) */
export const WEBSITE_URL = 'https://doop.design/?site'
