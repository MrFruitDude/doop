import type { TargetAdapter } from '../types.ts'

/* Cloudflare as a place to run the server. Its containers keep no disk: "All disk is ephemeral", and a restarted
   instance starts from the image again (developers.cloudflare.com/containers/faq/, checked 2026-12-09). A team server
   keeps its database and uploads on its disk, so it would lose them at the first restart. The tile stays, faded and
   saying why, until Containers keep a volume; Cloudflare already gives every team its address and tunnel. */

export const cloudflareTarget: TargetAdapter = {
  id: 'cloudflare',
  info: () => ({
    id: 'cloudflare',
    cost: '$5 a month',
    time: '3 min',
    access: 'cloudflare',
    regions: [],
    unavailable: true,
  }),
  deploy: () =>
    Promise.reject(new Error("Cloudflare's containers forget their disk on restart, so Doop can't run there yet")),
}
