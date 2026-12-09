import { afterEach, describe, expect, it } from 'vitest'
import { awsStackName, awsTarget, quickCreateUrl } from '../server/launch/targets/aws.ts'
import { awsTemplate } from '../server/launch/targets/aws-template.ts'
import type { DeployContext, LaunchRow } from '../server/launch/types.ts'
import { stubEnv, unstubAllEnvs } from './envStub.ts'

/**
 * The AWS target hands the person a CloudFormation quick-create link: the console reads the template URL, the stack
 * name and every `param_` from the link's fragment, so the link's shape is the contract. The template is checked as
 * text, since its short-form tags (`!Ref`, `!Sub`) are not plain YAML.
 */

afterEach(unstubAllEnvs)

const TEMPLATE_URL = 'https://doop-launch.s3.us-east-1.amazonaws.com/aws-template.yaml?v=2&x=a b'

function launchRow(overrides: Partial<LaunchRow> = {}): LaunchRow {
  return {
    id: 'launch1',
    ownerId: 'user1',
    teamName: 'FrontlineIQ',
    slug: 'frontlineiq',
    adminEmail: 'admin@example.com',
    joinDomain: null,
    target: 'aws',
    region: 'eu-central-1',
    targetAccount: null,
    targetToken: null,
    targetState: null,
    address: { kind: 'shared' },
    signIn: { google: true, microsoft: false, email: false },
    invites: 'us',
    status: 'launching',
    steps: [],
    codeHash: null,
    pendingCode: null,
    claimedAt: null,
    tunnelId: null,
    customHostnameId: null,
    relayClientId: null,
    notify: false,
    error: null,
    createdAt: 0,
    updatedAt: 0,
    readyAt: null,
    ...overrides,
  }
}

function context(launch: LaunchRow, saved: Record<string, unknown>[]): DeployContext {
  return {
    launch,
    code: 'Ab3_x-9QzLmN0pQrStUvWxYz',
    launchUrl: 'https://launch.example.com',
    image: 'ghcr.io/mrfruitdude/doop:0.31.0',
    accessToken: null,
    saveState: async (state) => {
      saved.push(state)
    },
    fetch,
  }
}

/** The part of the link after `#`, read as the console reads it: a path, then a query string. */
function fragment(url: string): { path: string; params: URLSearchParams } {
  const hash = new URL(url).hash.slice(1)
  const [path = '', query = ''] = hash.split('?')
  return { path, params: new URLSearchParams(query) }
}

describe('AWS target', () => {
  it('is offered only once a template is uploaded to S3', () => {
    stubEnv('LAUNCH_AWS_TEMPLATE_URL', undefined)
    expect(awsTarget.info().unavailable).toBe(true)
    stubEnv('LAUNCH_AWS_TEMPLATE_URL', TEMPLATE_URL)
    const info = awsTarget.info()
    expect(info.unavailable).toBe(false)
    expect(info).toMatchObject({ id: 'aws', access: 'aws-console', cost: '$18 a month', time: '5 min' })
    expect(info.regions.map((r) => r.id)).toEqual([
      'us-east-1',
      'us-west-2',
      'ca-central-1',
      'eu-central-1',
      'eu-west-1',
      'ap-southeast-1',
    ])
    expect(awsTarget.check).toBeUndefined()
  })

  it('answers a quick-create link in the launch region, every parameter filled in', async () => {
    stubEnv('LAUNCH_AWS_TEMPLATE_URL', TEMPLATE_URL)
    const saved: Record<string, unknown>[] = []
    const ctx = context(launchRow(), saved)
    const result = await awsTarget.deploy(ctx)
    const action = result.action
    if (action?.kind !== 'link') throw new Error('expected a link')
    expect(action.label).toBe('Open the AWS console')

    const url = new URL(action.url)
    expect(url.origin).toBe('https://eu-central-1.console.aws.amazon.com')
    expect(url.pathname).toBe('/cloudformation/home')
    expect(url.searchParams.get('region')).toBe('eu-central-1')

    const { path, params } = fragment(action.url)
    expect(path).toBe('/stacks/create/review')
    expect(params.get('templateURL')).toBe(TEMPLATE_URL)
    expect(params.get('stackName')).toBe('doop-frontlineiq')
    expect(params.get('param_LaunchUrl')).toBe('https://launch.example.com')
    expect(params.get('param_LaunchCode')).toBe(ctx.code)
    expect(params.get('param_Image')).toBe('ghcr.io/mrfruitdude/doop:0.31.0')
    // the template URL's own query must not leak into the link's
    expect(params.get('v')).toBeNull()
    expect(action.url).toContain(`templateURL=${encodeURIComponent(TEMPLATE_URL)}&`)

    expect(saved).toEqual([{ stackName: 'doop-frontlineiq', region: 'eu-central-1' }])
  })

  it('falls back to N. Virginia for no region or one it does not offer', async () => {
    stubEnv('LAUNCH_AWS_TEMPLATE_URL', TEMPLATE_URL)
    for (const region of [null, 'mars-north-1']) {
      const saved: Record<string, unknown>[] = []
      const result = await awsTarget.deploy(context(launchRow({ region }), saved))
      if (result.action?.kind !== 'link') throw new Error('expected a link')
      expect(new URL(result.action.url).host).toBe('us-east-1.console.aws.amazon.com')
      expect(saved[0]).toMatchObject({ region: 'us-east-1' })
    }
  })

  it('refuses to deploy without a template', async () => {
    stubEnv('LAUNCH_AWS_TEMPLATE_URL', undefined)
    await expect(awsTarget.deploy(context(launchRow(), []))).rejects.toThrow(/LAUNCH_AWS_TEMPLATE_URL/)
  })

  it('names stacks the way CloudFormation takes them', () => {
    const rule = /^[A-Za-z][A-Za-z0-9-]*$/
    for (const slug of ['frontlineiq', '42-labs', '', '---', 'Acme_Co', 'x'.repeat(200)]) {
      const name = awsStackName(slug)
      expect(name).toMatch(rule)
      expect(name.length).toBeLessThanOrEqual(128)
    }
    expect(awsStackName('42-labs')).toBe('doop-42-labs')
  })

  it('encodes each value once inside the fragment', () => {
    const url = quickCreateUrl({
      region: 'us-west-2',
      templateUrl: 'https://b.s3.amazonaws.com/t.yaml',
      stackName: 'doop-a',
      params: { LaunchCode: 'a&b=c#d' },
    })
    expect(fragment(url).params.get('param_LaunchCode')).toBe('a&b=c#d')
    expect(url.split('#')).toHaveLength(2)
  })
})

describe('AWS template', () => {
  const template = awsTemplate()

  it('takes the parameters the link fills in, by their exact names', () => {
    for (const name of ['LaunchUrl', 'LaunchCode', 'Image', 'InstanceType']) {
      expect(template).toMatch(new RegExp(`^  ${name}:$`, 'm'))
    }
    expect(template).toContain('Default: ghcr.io/mrfruitdude/doop:latest')
    expect(template).toContain('AllowedValues: [t4g.small, t4g.medium]')
    // the console ignores NoEcho parameters in a quick-create link, so the code must be a plain one
    expect(template).not.toMatch(/^\s+NoEcho:/m)
  })

  it('lets nothing in from outside', () => {
    expect(template).not.toMatch(/SecurityGroupIngress/)
    expect(template).not.toMatch(/AWS::EC2::SecurityGroupIngress/)
    expect(template).toMatch(/SecurityGroupEgress:\n\s+- IpProtocol: '-1'\n\s+CidrIp: 0\.0\.0\.0\/0/)
  })

  it('runs its own network and the arm64 Amazon Linux image, IMDSv2 only', () => {
    expect(template).toContain('CidrBlock: 10.42.0.0/16')
    expect(template).toContain('AWS::EC2::InternetGateway')
    expect(template).toContain('DestinationCidrBlock: 0.0.0.0/0')
    expect(template).toContain('{{resolve:ssm:/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-arm64}}')
    expect(template).toContain('HttpTokens: required')
  })

  it('keeps the data on its own disk, formatted only when empty', () => {
    expect(template).toMatch(/DataVolume:\n\s+Type: AWS::EC2::Volume\n\s+DeletionPolicy: Snapshot/)
    expect(template).toContain('VolumeType: gp3')
    expect(template).toContain('AWS::EC2::VolumeAttachment')
    expect(template).toContain('/dev/disk/by-id/nvme-Amazon_Elastic_Block_Store_$volume_serial')
    expect(template).toMatch(/if \[ -z "\$\(blkid -p -o value -s TYPE "\$device" \|\| true\)" \]; then\n\s+mkfs\.xfs/)
    expect(template).toContain('/var/lib/doop xfs')
  })

  it('starts the server in Docker with the launch code, and updates it nightly', () => {
    expect(template).toContain('dnf install -y docker')
    expect(template).toContain('systemctl enable --now docker')
    expect(template).toContain(
      'docker run -d --name doop --restart unless-stopped -v /var/lib/doop:/app/data -e DOOP_LAUNCH_URL -e DOOP_LAUNCH_CODE "$DOOP_IMAGE"',
    )
    expect(template).toContain("DOOP_LAUNCH_URL='${LaunchUrl}'")
    expect(template).toContain("DOOP_LAUNCH_CODE='${LaunchCode}'")
    expect(template).toContain("DOOP_IMAGE='${Image}'")
    expect(template).toContain('OnCalendar=*-*-* 04:00:00')
    expect(template).toContain('systemctl enable --now doop-update.timer')
  })

  it('snapshots the data disk every night, seven kept', () => {
    expect(template).toContain('Type: AWS::DLM::LifecyclePolicy')
    expect(template).toContain('Service: dlm.amazonaws.com')
    expect(template).toContain('AWSDataLifecycleManagerServiceRole')
    expect(template).toMatch(/RetainRule:\n\s+Count: 7/)
    expect(template).toMatch(/TargetTags:\n\s+- Key: doop-backup/)
  })

  it('tags what it makes and reports the instance', () => {
    expect(template.match(/Key: doop-launch/g)?.length).toBeGreaterThanOrEqual(8)
    expect(template).toMatch(/Outputs:\n\s+InstanceId:/)
  })

  it('has no tabs and no JavaScript left in it', () => {
    expect(template).not.toContain('\t')
    expect(template).not.toContain('undefined')
    expect(template.startsWith("AWSTemplateFormatVersion: '2010-09-09'")).toBe(true)
  })
})
