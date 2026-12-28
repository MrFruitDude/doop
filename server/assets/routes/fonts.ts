import { Router } from 'express'
import type { FontDetails } from '../../../shared/fonts.ts'
import { refuse, routesOn, signedIn } from '../../http/apiRoute.ts'
import { FontLimitError, addFont, deleteFont, listFonts } from '../fonts.ts'
import { library } from '../../http/middleware/gates.ts'
import { getAsset } from '../assets.ts'
import { readFontDetails } from '../fontFile.ts'

/** /api/fonts: the font libraries Settings and Workspace manage. `?workspace=`
 *  names a workspace's library (members only); without it the library is the
 *  signed-in person's own. The /api session gate upstream means impersonating
 *  admins can look but not change anything. */
export const fontsRouter = Router()
const on = routesOn(fontsRouter, '/api/fonts')

on('GET /api/fonts', library, ({ scope, user }) => listFonts(scope, user.id))

on('POST /api/fonts', library, async ({ scope, user, file, req }) => {
  try {
    return await addFont(scope, user, file, fileNameOf(req.get('x-file-name')))
  } catch (error) {
    if (error instanceof FontLimitError) return refuse(402, { error: error.message, upgrade: 'fonts' })
    throw error
  }
})

/* A face's variable axes and OpenType features, for the Design panel's type
   controls. Fonts are immutable /a/ assets that anyone holding the URL may
   download already, so the URL is the whole key; read once and kept. */
const FONT_DETAILS_KEPT = 256
const fontDetails = new Map<string, FontDetails>()

on('GET /api/fonts/details', signedIn, async ({ query: { url = '' } }) => {
  const id = /^\/a\/([\w-]+)\.(?:woff2|woff|ttf|otf)$/.exec(url)?.[1]
  if (!id) return refuse(400, 'not a font asset URL')
  const kept = fontDetails.get(id)
  if (kept) return kept
  const asset = await getAsset(id)
  if (!asset || !/^(font\/|application\/(font|x-font|vnd\.ms-opentype))/.test(asset.meta.mime))
    return refuse(404, 'font not found')
  const details = readFontDetails(asset.buf)
  if (fontDetails.size >= FONT_DETAILS_KEPT) fontDetails.delete(fontDetails.keys().next().value!)
  fontDetails.set(id, details)
  return details
})

on('DELETE /api/fonts/:id', signedIn, async ({ user, params }) =>
  (await deleteFont(params.id, user.id)) ? { ok: true } : refuse(404, 'font not found'),
)

function fileNameOf(header = ''): string {
  try {
    return decodeURIComponent(header)
  } catch {
    /* a malformed name is only cosmetic */
    return ''
  }
}
