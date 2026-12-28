import { PRO_UPLOAD_BYTES } from '../billing.ts'
import { z } from 'zod'
import { MAX_FONT_BYTES, type CustomFont, type FontDetails } from '../fonts.ts'
import { libraryQuery, orIgnored } from './fields.ts'
import { json, type RouteTable } from './route.ts'

/* Files people upload for their designs: images on a canvas, and the fonts of a library. */

export const fileRoutes = {
  /** an image, or a captured page's stylesheet when its type is `text/css`. The account's plan may
   *  allow less than this route does */
  'POST /api/canvases/:id/assets': {
    file: PRO_UPLOAD_BYTES,
    answer: json<{ url: string; mime: string; size: number }>(),
  },

  /** the fonts a canvas designs with: its workspace's, or its owner's */
  'GET /api/canvases/:id/fonts': { answer: json<CustomFont[]>() },

  'GET /api/fonts': { query: libraryQuery, answer: json<CustomFont[]>() },
  /** the file's name comes in the `X-File-Name` header, encoded as in a URL */
  'POST /api/fonts': {
    query: libraryQuery,
    file: MAX_FONT_BYTES,
    answer: json<CustomFont>(),
    failure: 'the font could not be saved — try again',
  },
  /** a library face's variable axes and OpenType features, by its `/a/` asset URL */
  'GET /api/fonts/details': {
    query: z.object({ url: orIgnored(z.string()) }),
    answer: json<FontDetails>(),
    failure: 'the font could not be read',
  },
  'DELETE /api/fonts/:id': {
    answer: json<{ ok: true }>(),
    failure: 'the font could not be removed — try again',
  },
} satisfies RouteTable
