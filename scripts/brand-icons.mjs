/* Draws the app icon, Zoop peeking up over its paper tile, from one SVG and
   renders every size the repo ships. Usage:
     node scripts/brand-icons.mjs '[["public/logo.png","tile",512], ...]'
   kinds: tile (rounded, transparent corners), square (full bleed, opaque: iOS,
   Android), macos (the 824-of-1024 grid). Feed the macos render to
   `bunx tauri icon` in desktop/ for the desktop set. Needs Chrome
   (CHROME_PATH, else the macOS default). */
import puppeteer from 'puppeteer-core'
const PAPER = '#f2f0ea',
  INK = '#14130f'
const zoop = `<g transform="translate(-17 38) scale(1.17)">
  <path fill="${INK}" d="M100 30 C 150 28 178 62 172 106 C 166 150 138 174 96 172 C 50 170 24 140 28 98 C 32 56 58 32 100 30 Z"/>
  <ellipse fill="${PAPER}" cx="80" cy="96" rx="15" ry="20"/><circle fill="${INK}" cx="86" cy="101" r="8"/>
  <ellipse fill="${PAPER}" cx="124" cy="96" rx="15" ry="20"/><circle fill="${INK}" cx="130" cy="101" r="8"/></g>`
/* one drawing, three grounds: a rounded tile filling the canvas, a full-bleed
   square (iOS, Android: the system masks it), and the macOS grid (824 of 1024) */
function svg(kind, size) {
  const inset = kind === 'macos' ? 100 : 0
  const t = kind === 'macos' ? 824 : 1024
  const rx = kind === 'square' ? 0 : kind === 'macos' ? 185 : 230
  const s = t / 200
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 1024 1024">
  <defs><clipPath id="c"><rect x="${inset}" y="${inset}" width="${t}" height="${t}" rx="${rx}"/></clipPath></defs>
  <rect x="${inset}" y="${inset}" width="${t}" height="${t}" rx="${rx}" fill="${PAPER}"/>
  <g clip-path="url(#c)"><g transform="translate(${inset} ${inset}) scale(${s})">${zoop}</g></g></svg>`
}
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
})
const page = await browser.newPage()
const out = JSON.parse(process.argv[2])
for (const [file, kind, size] of out) {
  await page.setViewport({ width: size, height: size, deviceScaleFactor: 1 })
  await page.setContent(`<html><body style="margin:0;background:transparent">${svg(kind, size)}</body></html>`)
  await page.screenshot({
    path: file,
    omitBackground: kind !== 'square',
    clip: { x: 0, y: 0, width: size, height: size },
  })
}
await browser.close()
console.log('rendered', out.length)
