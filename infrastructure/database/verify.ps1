$ErrorActionPreference = 'Stop'
$source = (Resolve-Path -LiteralPath $PSScriptRoot).Path
$build = 'postgres:17.12-bookworm@sha256:1eff563f6c868b9b433566e9f3cf6e5c79fbd3b95bf70ec7277d376cdbfc50d7'
$dockerArgs = @(
    'run', '--rm', '--pull', 'never', '--network', 'none', '--user', 'postgres',
    '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
    '--tmpfs', '/tmp:rw,nosuid,nodev,noexec,size=192m,mode=1777',
    '--tmpfs', '/var/lib/postgresql/data:rw,nosuid,nodev,noexec,size=8m',
    '--mount', "type=bind,source=$source,target=/naap-db,readonly",
    '--entrypoint', '/bin/bash', $build, '/naap-db/verify.sh'
)
docker @dockerArgs
exit $LASTEXITCODE
