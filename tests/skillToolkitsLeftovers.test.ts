import { readFileSync } from 'node:fs'
import type { PGlite } from '@electric-sql/pglite'
import { beforeAll, expect, it } from 'vitest'
import { migratedPglite } from './support/pgliteSnapshot.ts'

/** Migration 0100 gives the fork's skill toolkits the key upstream's 0094 gave skills: what a deleted workspace left
 *  behind goes, a person's and a live workspace's rows stay, and deleting a workspace now takes its rows with it. */

let client: PGlite

const left = async () => {
  const { rows } = await client.query<{ scope: string }>('select scope from skill_toolkits order by 1')
  return rows.map((row) => row.scope)
}

beforeAll(async () => {
  client = await migratedPglite()
  await client.exec(`drop index skill_toolkits_workspace_idx;
    alter table skill_toolkits drop column workspace_id;
    insert into workspaces (id, name, owner_id, created_at, updated_at) values ('kept', 'Kept', 'ada', 1, 1);
    insert into skill_toolkits (scope, toolkit, added_by, added_at)
      values ('ws:kept', 'brand', 'ada', 1), ('ws:gone', 'brand', 'ada', 1), ('user:ada', 'brand', 'ada', 1)`)
})

it('removes the toolkits of a workspace that is gone, and keeps the rest', async () => {
  const migration = new URL('../server/db/migrations/0100_skill_toolkits_workspace_key.sql', import.meta.url)
  await client.transaction(async (tx) => {
    for (const statement of readFileSync(migration, 'utf8').split('--> statement-breakpoint')) await tx.exec(statement)
  })
  expect(await left()).toEqual(['user:ada', 'ws:kept'])

  await client.exec(`delete from workspaces where id = 'kept'`)
  expect(await left()).toEqual(['user:ada'])
})
