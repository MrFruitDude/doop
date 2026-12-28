/**
 * The CloudFormation template behind the AWS target (.context/reference/launch.md, Hosting targets). AWS has no sign-in a
 * third party can act through, so the person opens a quick-create link in their own console, reviews this stack and
 * clicks Create. The instance starts the team server in Docker with its launch code; the server's claim is what tells
 * the launch host it worked, since the launch host never sees into the account.
 *
 * The launch host serves it at /launch/aws-template.yaml, and an operator uploads that file to S3: a quick-create link
 * only takes a template from an S3 URL (LAUNCH_AWS_TEMPLATE_URL).
 *
 * Written as text rather than built from an object: the short-form tags (`!Ref`, `!Sub`) are not plain YAML, and a
 * person reviewing the stack reads it as it is here. Every `${...}` CloudFormation substitutes is escaped below so the
 * template literal leaves it alone.
 */
export function awsTemplate(): string {
  return `AWSTemplateFormatVersion: '2010-09-09'
Description: >-
  A Doop team server. One small Graviton instance in a network of its own, with no inbound port: it reaches people
  through its own Cloudflare tunnel. Its data lives on a separate disk, snapshotted every night.

Metadata:
  AWS::CloudFormation::Interface:
    ParameterGroups:
      - Label:
          default: Filled in by the launch page
        Parameters: [LaunchUrl, LaunchCode, Image]
      - Label:
          default: Size
        Parameters: [InstanceType]
    ParameterLabels:
      LaunchUrl:
        default: Launch page
      LaunchCode:
        default: Launch code
      Image:
        default: Server image
      InstanceType:
        default: Instance size

Parameters:
  LaunchUrl:
    Type: String
    Description: Where the server collects its settings the first time it starts. Leave as the launch page set it.
    AllowedPattern: '^https?://[A-Za-z0-9._:/-]+$'
  # A plain parameter, not NoEcho: the console does not prefill NoEcho parameters from the link. The code works once,
  # and the server spends it within minutes of starting.
  LaunchCode:
    Type: String
    Description: The one-time code the server claims its launch with. Leave as the launch page set it.
    AllowedPattern: '^[A-Za-z0-9_-]+$'
  Image:
    Type: String
    Default: ghcr.io/mrfruitdude/doop:latest
    Description: The Doop server image (multi-arch; this stack runs arm64).
    AllowedPattern: '^[a-z0-9][a-z0-9._/:@-]*$'
  InstanceType:
    Type: String
    Default: t4g.small
    AllowedValues: [t4g.small, t4g.medium]
    Description: t4g.small suits a team of a few dozen; t4g.medium doubles the memory.

Resources:
  # A network of its own: some accounts have no default VPC, and nothing here should share one with other work.
  Vpc:
    Type: AWS::EC2::VPC
    Properties:
      CidrBlock: 10.42.0.0/16
      EnableDnsSupport: true
      EnableDnsHostnames: true
      Tags:
        - Key: Name
          Value: !Ref AWS::StackName
        - Key: doop-launch
          Value: !Ref AWS::StackName

  InternetGateway:
    Type: AWS::EC2::InternetGateway
    Properties:
      Tags:
        - Key: doop-launch
          Value: !Ref AWS::StackName

  GatewayAttachment:
    Type: AWS::EC2::VPCGatewayAttachment
    Properties:
      VpcId: !Ref Vpc
      InternetGatewayId: !Ref InternetGateway

  # Public so the instance reaches the internet without a NAT gateway, which would cost more than the instance.
  # The security group below still lets nothing in.
  Subnet:
    Type: AWS::EC2::Subnet
    Properties:
      VpcId: !Ref Vpc
      CidrBlock: 10.42.0.0/24
      AvailabilityZone: !Select [0, !GetAZs '']
      MapPublicIpOnLaunch: true
      Tags:
        - Key: doop-launch
          Value: !Ref AWS::StackName

  RouteTable:
    Type: AWS::EC2::RouteTable
    Properties:
      VpcId: !Ref Vpc
      Tags:
        - Key: doop-launch
          Value: !Ref AWS::StackName

  DefaultRoute:
    Type: AWS::EC2::Route
    DependsOn: GatewayAttachment
    Properties:
      RouteTableId: !Ref RouteTable
      DestinationCidrBlock: 0.0.0.0/0
      GatewayId: !Ref InternetGateway

  SubnetRouteTableAssociation:
    Type: AWS::EC2::SubnetRouteTableAssociation
    Properties:
      SubnetId: !Ref Subnet
      RouteTableId: !Ref RouteTable

  # No ingress rule at all: the server is reached only through the tunnel it opens outwards.
  SecurityGroup:
    Type: AWS::EC2::SecurityGroup
    Properties:
      GroupDescription: Doop team server, outbound only
      VpcId: !Ref Vpc
      SecurityGroupEgress:
        - IpProtocol: '-1'
          CidrIp: 0.0.0.0/0
      Tags:
        - Key: doop-launch
          Value: !Ref AWS::StackName

  # The team's data, apart from the instance so replacing the instance keeps it, and snapshotted when the stack is
  # deleted. The doop-backup tag is what the nightly snapshot policy looks for.
  DataVolume:
    Type: AWS::EC2::Volume
    DeletionPolicy: Snapshot
    UpdateReplacePolicy: Snapshot
    Properties:
      AvailabilityZone: !GetAtt Subnet.AvailabilityZone
      Size: 10
      VolumeType: gp3
      Encrypted: true
      Tags:
        - Key: Name
          Value: !Sub '\${AWS::StackName}-data'
        - Key: doop-launch
          Value: !Ref AWS::StackName
        - Key: doop-backup
          Value: !Ref AWS::StackName

  Instance:
    Type: AWS::EC2::Instance
    # The route out has to be there before the first boot, which pulls the image.
    DependsOn: [DefaultRoute, SubnetRouteTableAssociation]
    Properties:
      ImageId: '{{resolve:ssm:/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-arm64}}'
      InstanceType: !Ref InstanceType
      SubnetId: !Ref Subnet
      SecurityGroupIds:
        - !Ref SecurityGroup
      # IMDSv2 only, and one hop, so a container on the instance cannot reach the metadata service.
      MetadataOptions:
        HttpEndpoint: enabled
        HttpTokens: required
        HttpPutResponseHopLimit: 1
      # Room for Docker images, which live on the root disk; the team's data does not.
      BlockDeviceMappings:
        - DeviceName: /dev/xvda
          Ebs:
            VolumeSize: 12
            VolumeType: gp3
            Encrypted: true
            DeleteOnTermination: true
      Tags:
        - Key: Name
          Value: !Ref AWS::StackName
        - Key: doop-launch
          Value: !Ref AWS::StackName
      UserData:
        Fn::Base64: !Sub |
          #!/bin/bash
          set -euo pipefail
          exec > >(tee -a /var/log/doop-setup.log) 2>&1
          # User data runs once, so a network hiccup while installing must not leave a half-built server.
          retry() { for attempt in 1 2 3 4 5 6 7 8 9 10; do "$@" && return 0; sleep 15; done; return 1; }

          # The data disk: attached after the instance starts, and named by its volume id on Nitro (an NVMe device
          # whose serial is the id without its dash), so wait for it and look it up rather than assume a name.
          volume_serial=$(echo '\${DataVolume}' | tr -d -)
          device=''
          for attempt in $(seq 1 120); do
            for candidate in "/dev/disk/by-id/nvme-Amazon_Elastic_Block_Store_$volume_serial" /dev/sdf /dev/xvdf; do
              if [ -b "$candidate" ]; then device=$(readlink -f "$candidate"); break 2; fi
            done
            name=$(lsblk -dn -o NAME,SERIAL | awk -v serial="$volume_serial" '$2 == serial { print $1 }')
            if [ -n "$name" ] && [ -b "/dev/$name" ]; then device="/dev/$name"; break; fi
            sleep 5
          done
          if [ -z "$device" ]; then echo "The data disk never appeared."; exit 1; fi

          # Format only a disk with no filesystem yet: after an instance replacement it already holds the team's data.
          if [ -z "$(blkid -p -o value -s TYPE "$device" || true)" ]; then
            mkfs.xfs "$device"
            udevadm settle
          fi
          mkdir -p /var/lib/doop
          uuid=$(blkid -p -o value -s UUID "$device")
          if ! grep -q "$uuid" /etc/fstab; then
            echo "UUID=$uuid /var/lib/doop xfs defaults,nofail 0 2" >> /etc/fstab
          fi
          mount -a

          retry dnf install -y docker
          systemctl enable --now docker

          # What the container starts with, kept where only root reads it, for the first start and every update.
          install -d -m 700 /etc/doop
          cat > /etc/doop/launch.env <<'ENV'
          DOOP_LAUNCH_URL='\${LaunchUrl}'
          DOOP_LAUNCH_CODE='\${LaunchCode}'
          DOOP_IMAGE='\${Image}'
          ENV
          chmod 600 /etc/doop/launch.env

          cat > /usr/local/bin/doop-run <<'RUN'
          #!/bin/bash
          set -euo pipefail
          set -a
          . /etc/doop/launch.env
          set +a
          docker run -d --name doop --restart unless-stopped -v /var/lib/doop:/app/data -e DOOP_LAUNCH_URL -e DOOP_LAUNCH_CODE "$DOOP_IMAGE"
          RUN
          chmod 700 /usr/local/bin/doop-run

          # The nightly update: the newest image, started again on the same data, only when the image changed.
          cat > /usr/local/bin/doop-update <<'UPDATE'
          #!/bin/bash
          set -euo pipefail
          . /etc/doop/launch.env
          docker pull "$DOOP_IMAGE" >/dev/null
          running=$(docker inspect --format '{{.Image}}' doop 2>/dev/null || true)
          newest=$(docker image inspect --format '{{.Id}}' "$DOOP_IMAGE")
          if [ "$running" != "$newest" ]; then
            docker rm -f doop >/dev/null 2>&1 || true
            /usr/local/bin/doop-run >/dev/null
          fi
          docker image prune -f >/dev/null
          UPDATE
          chmod 700 /usr/local/bin/doop-update

          cat > /etc/systemd/system/doop-update.service <<'UNIT'
          [Unit]
          Description=Update the Doop team server
          After=docker.service
          Requires=docker.service

          [Service]
          Type=oneshot
          ExecStart=/usr/local/bin/doop-update
          UNIT

          cat > /etc/systemd/system/doop-update.timer <<'UNIT'
          [Unit]
          Description=Update the Doop team server every night

          [Timer]
          OnCalendar=*-*-* 04:00:00
          RandomizedDelaySec=1h
          Persistent=true

          [Install]
          WantedBy=timers.target
          UNIT

          systemctl daemon-reload
          systemctl enable --now doop-update.timer

          . /etc/doop/launch.env
          retry docker pull "$DOOP_IMAGE"
          if ! docker inspect doop >/dev/null 2>&1; then
            /usr/local/bin/doop-run
          fi

  DataVolumeAttachment:
    Type: AWS::EC2::VolumeAttachment
    Properties:
      InstanceId: !Ref Instance
      VolumeId: !Ref DataVolume
      Device: /dev/sdf

  # Lets Data Lifecycle Manager take and delete the snapshots. Creating a role is why the console asks the person to
  # tick "I acknowledge that AWS CloudFormation might create IAM resources" before Create.
  SnapshotRole:
    Type: AWS::IAM::Role
    Properties:
      AssumeRolePolicyDocument:
        Version: '2012-10-17'
        Statement:
          - Effect: Allow
            Principal:
              Service: dlm.amazonaws.com
            Action: sts:AssumeRole
      ManagedPolicyArns:
        - !Sub 'arn:\${AWS::Partition}:iam::aws:policy/service-role/AWSDataLifecycleManagerServiceRole'
      Tags:
        - Key: doop-launch
          Value: !Ref AWS::StackName

  # A snapshot of the data disk every night, the newest seven kept.
  SnapshotPolicy:
    Type: AWS::DLM::LifecyclePolicy
    Properties:
      Description: !Sub 'Nightly snapshots of \${AWS::StackName} data'
      State: ENABLED
      ExecutionRoleArn: !GetAtt SnapshotRole.Arn
      PolicyDetails:
        PolicyType: EBS_SNAPSHOT_MANAGEMENT
        ResourceTypes: [VOLUME]
        TargetTags:
          - Key: doop-backup
            Value: !Ref AWS::StackName
        Schedules:
          - Name: Nightly
            CreateRule:
              Interval: 24
              IntervalUnit: HOURS
              Times: ['03:00']
            RetainRule:
              Count: 7
            CopyTags: true
      Tags:
        - Key: doop-launch
          Value: !Ref AWS::StackName

Outputs:
  InstanceId:
    Description: The instance running the team server
    Value: !Ref Instance
`
}
