import type { TargetAdapter } from '../types.ts'
import { env } from '../../env.ts'

/* AWS: no sign-in a third party can act through. The wizard hands the person a CloudFormation quick-create link
   (server/launch/targets/aws-template.ts) that opens their own console on the stack, filled in; they review it and
   click Create. The launch host cannot see into the account, so there is no `check`: the server's claim is the only
   word that it started. */

/** Regions with Graviton (t4g) instances, nearest the teams Doop launches for first. */
const AWS_REGIONS = [
  { id: 'us-east-1', label: 'N. Virginia' },
  { id: 'us-west-2', label: 'Oregon' },
  { id: 'ca-central-1', label: 'Canada' },
  { id: 'eu-central-1', label: 'Frankfurt' },
  { id: 'eu-west-1', label: 'Ireland' },
  { id: 'ap-southeast-1', label: 'Singapore' },
] as const

const DEFAULT_REGION = 'us-east-1'

/** A stack name CloudFormation takes: a letter first, then letters, digits and dashes, at most 128. */
export function awsStackName(slug: string): string {
  const label = slug
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return (label ? `doop-${label}` : 'doop').slice(0, 128).replace(/-+$/, '')
}

/** The console page that opens the stack ready to create, every parameter but the IAM acknowledgement filled in. */
export function quickCreateUrl(input: {
  region: string
  templateUrl: string
  stackName: string
  params: Record<string, string>
}): string {
  const { region, templateUrl, stackName, params } = input
  // The console reads these from the fragment, after `#`: a router path with its own query string, so each value is
  // encoded once. Parameter names are case-sensitive and must match the template's.
  const query = [
    `templateURL=${encodeURIComponent(templateUrl)}`,
    `stackName=${encodeURIComponent(stackName)}`,
    ...Object.entries(params).map(([name, value]) => `param_${name}=${encodeURIComponent(value)}`),
  ].join('&')
  const host = `${region}.console.aws.amazon.com`
  return `https://${host}/cloudformation/home?region=${region}#/stacks/create/review?${query}`
}

function regionOf(region: string | null): string {
  return AWS_REGIONS.some((r) => r.id === region) && region ? region : DEFAULT_REGION
}

export const awsTarget: TargetAdapter = {
  id: 'aws',
  info: () => ({
    id: 'aws',
    /* a t4g.small, 22 GB of gp3, snapshots and the public IPv4 address */
    cost: '$18 a month',
    time: '5 min',
    access: 'aws-console',
    regions: AWS_REGIONS.map((r) => ({ id: r.id, label: r.label })),
    // a quick-create link only takes a template from S3, so without one uploaded there is nothing to link to
    unavailable: !env.LAUNCH_AWS_TEMPLATE_URL,
  }),
  deploy: async ({ launch, code, launchUrl, image, saveState }) => {
    const templateUrl = env.LAUNCH_AWS_TEMPLATE_URL
    if (!templateUrl) throw new Error('AWS is not set up on this launch host (LAUNCH_AWS_TEMPLATE_URL)')
    const region = regionOf(launch.region)
    const stackName = awsStackName(launch.slug)
    await saveState({ stackName, region })
    const url = quickCreateUrl({
      region,
      templateUrl,
      stackName,
      params: { LaunchUrl: launchUrl, LaunchCode: code, Image: image },
    })
    return { action: { kind: 'link', url, label: 'Open the AWS console' } }
  },
}
