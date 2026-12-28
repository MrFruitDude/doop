import { describe, expect, it } from 'vitest'
import { MAX_SKILL_BODY, MAX_SKILL_DESCRIPTION } from '../shared/skills.ts'
import { skillRoutes } from '../shared/api/skills.ts'
import { SKILL_TOOLKITS } from '../server/workspaces/builtinSkills.ts'
import { RESIDENT_TOOL_NAMES } from '../server/agents/resident.ts'

const skills = SKILL_TOOLKITS.flatMap((toolkit) => toolkit.skills)

describe('the toolkits that ship with Zoop', () => {
  it('give every skill a handle once, across every toolkit', () => {
    const handles = skills.map((skill) => skill.handle)
    expect(new Set(handles).size).toBe(handles.length)
  })

  it('keep every skill savable as a team skill, so Duplicate to edit works', () => {
    for (const skill of skills) {
      expect(skill.body.length).toBeLessThanOrEqual(MAX_SKILL_BODY)
      expect(skill.description.length).toBeLessThanOrEqual(MAX_SKILL_DESCRIPTION)
      expect(skillRoutes['POST /api/skills'].body.safeParse(skill).success).toBe(true)
    }
  })

  it('name only tools the resident agent has', () => {
    const tools = new Set(RESIDENT_TOOL_NAMES)
    for (const skill of skills) {
      /* a tool name is a snake_case word of two parts or more */
      const named = new Set(skill.body.match(/\b[a-z]+(?:_[a-z]+)+\b/g) ?? [])
      const unknown = [...named].filter((name) => !tools.has(name) && !NOT_TOOLS.has(name))
      expect(unknown, `/${skill.handle} names tools the resident lacks`).toEqual([])
    }
  })
})

/* snake_case words in the bodies that are parameters, not tools */
const NOT_TOOLS = new Set(['as_reference', 'awaiting_answer', 'frame_id'])
