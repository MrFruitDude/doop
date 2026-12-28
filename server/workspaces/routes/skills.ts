import { Router } from 'express'
import { refuse, routesOn } from '../../http/apiRoute.ts'
import { library } from '../../http/middleware/gates.ts'
import { createSkill, deleteSkill, listSkills, listToolkits, setToolkitAdded, updateSkill } from '../skills.ts'

/** /api/skills: the skills Settings and Workspace manage. `?workspace=` names
 *  a workspace's (members only); without it they are the signed-in person's
 *  own, used on their personal canvases. Nothing on a canvas shows skills, so
 *  no room hears about changes: a run reads them when it starts. */
export const skillsRouter = Router()
const on = routesOn(skillsRouter, '/api/skills')

on('GET /api/skills', library, ({ scope, user }) => listSkills(scope, user.id))

on('POST /api/skills', library, ({ scope, allowed, user, body }) => createSkill(scope, user.id, body, allowed))

on(
  'PATCH /api/skills/:handle',
  library,
  async ({ scope, allowed, user, params, body }) =>
    (await updateSkill(scope, user.id, params.handle, body, allowed)) ?? refuse(404, 'skill not found'),
)

on('DELETE /api/skills/:handle', library, async ({ scope, allowed, user, params }) =>
  (await deleteSkill(scope, user.id, params.handle, allowed)) ? { ok: true } : refuse(404, 'skill not found'),
)

/* the toolkits that ship with Zoop (server/workspaces/builtinSkills.ts), each with its
   skills' text, and whether this scope added them; PUT adds one, DELETE
   takes it away */
on('GET /api/skills/toolkits', library, ({ scope, user }) => listToolkits(scope, user.id))

on('PUT /api/skills/toolkits/:id', library, async ({ scope, allowed, user, params }) =>
  (await setToolkitAdded(scope, user.id, params.id, true, allowed))
    ? listToolkits(scope, user.id)
    : refuse(404, 'toolkit not found'),
)

on('DELETE /api/skills/toolkits/:id', library, async ({ scope, allowed, user, params }) =>
  (await setToolkitAdded(scope, user.id, params.id, false, allowed))
    ? listToolkits(scope, user.id)
    : refuse(404, 'toolkit not found'),
)
