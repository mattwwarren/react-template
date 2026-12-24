// Ticket 72 acceptance: verify both generated profiles against independent answer and file expectations.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'

const repo = resolve(import.meta.dirname, '../..')
const updateAnswerCheck = String.raw`
import json, sys
from pathlib import Path
import yaml

mode, *args = sys.argv[1:]
def load(project):
    path = Path(project)
    if path.is_dir(): path /= '.copier-answers.yml'
    value = yaml.safe_load(path.read_text(encoding='utf-8'))
    if not isinstance(value, dict): raise SystemExit(f'{path} did not contain a YAML mapping')
    return path, value

def check_current(args):
    project, template, revision, profile, provider, name, slug, description, port, api_url, mocks = args
    path, answers = load(project)
    expected = {'_src_path': str(Path(template).resolve()), '_commit': revision, 'project_name': name,
                'project_slug': slug, 'profile': profile, 'description': description, 'port': int(port),
                'api_url': api_url, 'use_mocks': mocks == 'true'}
    for key, value in expected.items():
        if answers.get(key) != value: raise SystemExit(f'{path}: expected {key}={value!r}, got {answers.get(key)!r}')
    if type(answers.get('port')) is not int or type(answers.get('use_mocks')) is not bool:
        raise SystemExit(f'{path}: port/use_mocks answer types are wrong')
    if 'auth_enabled' in answers: raise SystemExit(f'{path}: retired auth_enabled answer remains')
    if profile == 'demo' and answers.get('auth_provider') != provider:
        raise SystemExit(f'{path}: expected auth_provider={provider!r}, got {answers.get("auth_provider")!r}')
    if profile == 'minimal' and 'auth_provider' in answers: raise SystemExit(f'{path}: minimal project saved auth_provider')
    package = json.loads((Path(project) / 'package.json').read_text(encoding='utf-8'))
    if package.get('name') != slug or package.get('description') != description:
        raise SystemExit(f'{Path(project) / "package.json"}: generated identity or description differs')

def check_previous(args):
    project, revision = args
    path, answers = load(project)
    if answers.get('_commit') != revision or answers.get('project_name') != 'Test Project':
        raise SystemExit(f'{path}: previous project revision or name changed')
    if type(answers.get('port')) is not int or type(answers.get('use_mocks')) is not bool:
        raise SystemExit(f'{path}: previous project has invalid port or use_mocks types')
    profile, provider = answers.get('profile', 'demo'), answers.get('auth_provider')
    if profile not in ('demo', 'minimal'): raise SystemExit(f'{path}: unsupported profile {profile!r}')
    if profile == 'demo' and provider not in (None, 'none', 'mock', 'ory', 'auth0', 'keycloak', 'cognito'):
        raise SystemExit(f'{path}: unsupported demo provider {provider!r}')
    package = json.loads((Path(project) / 'package.json').read_text(encoding='utf-8'))
    if package.get('name') != answers.get('project_slug', 'test-project'):
        raise SystemExit(f'{Path(project) / "package.json"}: package name does not match saved slug')

def normalize(answers):
    answers.pop('_commit', None); answers.pop('_src_path', None); answers.pop('auth_enabled', None)
    answers['profile'] = answers.get('profile', 'demo')
    if answers['profile'] == 'demo' and answers.get('auth_provider') in (None, '', 'none'):
        answers['auth_provider'] = 'mock'
    return answers

if mode == 'current': check_current(args)
elif mode == 'previous': check_previous(args)
elif mode == 'snapshot':
    path, answers = load(args[0]); Path(args[1]).write_text(json.dumps(normalize(answers), sort_keys=True), encoding='utf-8')
elif mode == 'compare':
    path, answers = load(args[0]); before = json.loads(Path(args[1]).read_text(encoding='utf-8'))
    if normalize(answers) != before: raise SystemExit(f'{path}: saved Copier answers changed during update')
else: raise SystemExit(f'unknown Copier answer check mode: {mode}')
`

if (process.argv[2] === '--update-answers') {
  const result = spawnSync('uv', ['run', '--with', 'pyyaml', 'python', '-c', updateAnswerCheck, ...process.argv.slice(3)], {
    cwd: repo, encoding: 'utf8',
  })
  if (result.stdout) process.stdout.write(result.stdout)
  if (result.stderr) process.stderr.write(result.stderr)
  if (result.error) throw result.error
  process.exit(result.status ?? 1)
}

const source = resolve(process.argv[2] ?? join(repo, '.templatized'))
const temp = mkdtempSync(join(tmpdir(), 'react-template-output-'))
const projectName = 'A Long Project Name For Minimal Profile Reflow Checks'
const apiUrl = 'http://backend.example:9000'
const help = {
  profile: 'Choose a project profile. demo includes a protected example app with sign-in, seeded API mocks, realtime, Docker and DevSpace. minimal includes a public home page and development tools without authentication, demo features or deployment files.',
  auth_provider: 'Choose the development sign-in provider for the protected demo. mock provides local sign-in. ory, auth0, keycloak and cognito require their SDK and public configuration for live sign-in. Configure production authentication separately.',
  use_mocks: 'Start MSW automatically with npm run dev? Both profiles include MSW. demo includes seeded API handlers and minimal starts with no handlers. npm run dev:mock always starts MSW.',
}
const rawMessage = 'This checkout is the runnable React app. Generate from the published template with --vcs-ref copier, or run ./scripts/templatize.sh and use .templatized/ as the Copier source.'

function fail(result, detail) {
  if (result.error) throw result.error
  assert.equal(result.status, 0, `${detail}\n${result.stdout}\n${result.stderr}`)
}

function copy(name, answers, { quiet = true, skipTasks = true } = {}) {
  const destination = join(temp, name)
  const args = ['copy', source, destination, '--defaults', '--trust']
  if (skipTasks) args.push('--skip-tasks')
  if (quiet) args.push('--quiet')
  for (const [key, value] of Object.entries(answers)) args.push('--data', `${key}=${value}`)
  const result = spawnSync('copier', args, {
    cwd: repo,
    encoding: 'utf8',
    env: { ...process.env, NO_COLOR: '1', TERM: 'dumb' },
    timeout: 120_000,
  })
  return { destination, result }
}

function text(path) {
  return readFileSync(path, 'utf8')
}

function envValues(path) {
  return Object.fromEntries(text(path).split(/\r?\n/)
    .filter((line) => /^[A-Z0-9_]+=/.test(line))
    .map((line) => {
      const index = line.indexOf('=')
      return [line.slice(0, index), line.slice(index + 1)]
    }))
}

function filesUnder(root) {
  const result = []
  function walk(path) {
    for (const name of readdirSync(path)) {
      const full = join(path, name)
      const info = statSync(full)
      if (info.isDirectory()) walk(full)
      else if (info.isFile()) result.push(relative(root, full).replaceAll('\\', '/'))
    }
  }
  walk(root)
  return result
}

function assertCommon(root, expected) {
  const packageJson = JSON.parse(text(join(root, 'package.json')))
  const answers = text(join(root, '.copier-answers.yml'))
  assert.equal(packageJson.name, expected.slug)
  assert.equal(packageJson.description, expected.description)
  assert.match(answers, new RegExp(`^profile: ${expected.profile}$`, 'm'))
  assert.match(answers, new RegExp(`^port: ${expected.port}$`, 'm'))
  assert.match(answers, new RegExp(`^use_mocks: ${expected.mocks}$`, 'm'))
  assert.doesNotMatch(answers, /auth_enabled|project_slug_underscore/)
  assert.ok(!filesUnder(root).some((path) => path.startsWith('demo/') || path.startsWith('minimal/')),
    'generated project contains a sibling profile tree')
  for (const envPath of ['.env.development', '.env.example']) {
    const env = envValues(join(root, envPath))
    assert.equal(env.VITE_API_URL, expected.apiUrl)
    assert.equal(env.VITE_USE_MOCKS, expected.mocks)
  }
  assert.match(text(join(root, 'vite.config.ts')), new RegExp(`port: ${expected.port},`))
  assert.ok(filesUnder(root).includes('src/api/generated/types.ts'))
  assert.ok(filesUnder(root).includes('tests/fixtures/openapi-stub.json'))
  for (const rel of [
    '.claude/skills/ui-change/SKILL.md',
    '.claude/agents/ux-reviewer.md',
    'UX-CONVENTIONS.md',
    'docs/ux-baseline.md',
    'harness.lock',
    'harness.config.json',
  ]) assert.ok(filesUnder(root).includes(rel), `missing retained harness file ${rel}`)

  for (const path of filesUnder(root)) {
    if (!/\.(?:ts|tsx|js|mjs|json|ya?ml|md)$/.test(path)) continue
    const contents = text(join(root, path))
    assert.doesNotMatch(contents, /\{\{\s*(?:project_name|project_slug|port|api_url)\b/,
      `unrendered template marker in ${path}`)
    if (!path.endsWith('.md')) continue
    assert.doesNotMatch(contents,
      /copier\.yaml|scripts\/templatize|validate-template|publish-template|template-boot|boot probe/i,
      `maintainer-only reference in ${path}`)
    assert.doesNotMatch(contents, /\{%|<!-- (?:profile:|demo-row|template-only)/,
      `unconverted profile or template marker in ${path}`)
  }
}

function startupBlock(profile, answers) {
  const prefix = [
    `Project ${answers.projectName} generated successfully!`,
    '',
    profile === 'demo' ? 'Demo profile' : 'Minimal profile',
    '  1. cd "' + answers.destination + '"',
    '  2. Run npm install if setup did not install dependencies.',
    '  3. Run npm run dev.',
  ]
  if (profile === 'demo') {
    prefix.push(
      `  4. Open http://localhost:${answers.port} and sign in to the protected demo.`,
      '',
      `Development sign-in provider: ${answers.provider}`,
      answers.provider === 'mock'
        ? 'Use the local mock sign-in form.'
        : `For live sign-in, install the ${answers.provider} SDK and set its public configuration as described in CONFIGURATION-GUIDE.md. Configure production authentication separately.`,
      `MSW on npm run dev: ${answers.mocks === 'true' ? 'on' : 'off'}`,
      `Development API URL: ${answers.apiUrl}`,
      'Run npm run dev:mock to start MSW with seeded demo handlers.',
      'Run VITE_USE_MOCKS=false npm run dev to use the configured backend.',
    )
  } else {
    prefix.push(
      `  4. Open http://localhost:${answers.port} to see your public home page.`,
      '',
      'The home page requires no sign-in or backend.',
      `MSW on npm run dev: ${answers.mocks === 'true' ? 'on' : 'off'}`,
      'MSW starts with no API handlers. Add handlers in src/mocks/handlers/ as needed.',
      `Development API URL: ${answers.apiUrl}`,
      'Run npm run dev:mock to start MSW explicitly.',
      'Run VITE_USE_MOCKS=false npm run dev to start without MSW.',
    )
  }
  return prefix.join('\n')
}

function assertDemo(root, provider, mocks, port = 5174) {
  const description = 'Custom profile test'
  assertCommon(root, { profile: 'demo', slug: 'profile-check', description, port, apiUrl, mocks })
  const packageJson = JSON.parse(text(join(root, 'package.json')))
  const env = text(join(root, '.env.development'))
  assert.match(env, new RegExp(`^VITE_AUTH_PROVIDER=${provider}$`, 'm'))
  assert.match(env, new RegExp(`^VITE_WS_URL=${apiUrl}$`, 'm'))
  assert.ok(packageJson.scripts['test:integration'])
  assert.ok(packageJson.scripts['docker:dev'])
  assert.ok(packageJson.dependencies['socket.io-client'])
  assert.ok(packageJson.devDependencies['@faker-js/faker'])
  for (const rel of ['src/auth', 'src/features', 'src/realtime', 'docker/Dockerfile', 'devspace.yaml', 'playwright.integration.config.ts']) {
    assert.ok(filesUnder(root).some((path) => path === rel || path.startsWith(`${rel}/`)), `demo missing ${rel}`)
  }
  assert.match(text(join(root, 'src/features/auth/ProtectedRoute.tsx')), /Navigate to="\/login"/)
  assert.match(text(join(root, 'vite.config.ts')), /react-template-optional-auth-sdk-fallback/)
}

function assertMinimal(root, mocks, port = 5174) {
  const description = 'Minimal profile test'
  assertCommon(root, { profile: 'minimal', slug: 'profile-check', description, port, apiUrl, mocks })
  const packageJson = JSON.parse(text(join(root, 'package.json')))
  const files = filesUnder(root)
  const env = text(join(root, '.env.development'))
  assert.doesNotMatch(env, /^VITE_(?:AUTH_PROVIDER|WS_URL)=/m)
  assert.doesNotMatch(text(join(root, '.copier-answers.yml')), /^auth_provider:/m)
  assert.equal(packageJson.scripts['test:integration'], undefined)
  assert.equal(packageJson.scripts['docker:dev'], undefined)
  assert.equal(packageJson.dependencies['socket.io-client'], undefined)
  assert.equal(packageJson.devDependencies['@faker-js/faker'], undefined)
  for (const rel of [
    'src/auth', 'src/features', 'src/realtime', 'src/hooks', 'src/components/layout',
    'src/api/client.ts', 'src/api/users.ts', 'src/mocks/factories', 'src/mocks/handlers/users.ts',
    'docker', '.dockerignore', 'devspace.yaml', 'deployment', 'scripts/k3d-up.sh',
    'playwright.integration.config.ts', 'tests/integration', 'tests/types', 'INSTANCES.md',
  ]) assert.ok(!files.some((path) => path === rel || path.startsWith(`${rel}/`)), `minimal contains ${rel}`)
  assert.ok(files.includes('src/components/shared/ErrorBoundary.tsx'))
  assert.ok(files.includes('src/components/ui/button.tsx'))
  assert.ok(files.includes('scripts/test/playwright-server.test.mjs'))
  assert.ok(files.includes('src/mocks/handlers/index.ts'))
  assert.ok(files.includes('.husky/pre-commit'), 'minimal lost the pre-commit hook')
  assert.match(text(join(root, 'src/mocks/handlers/index.ts')), /RequestHandler\[\]\s*=\s*\[\]/)
  assert.match(text(join(root, 'README.md')), /Minimal React project/)
  assert.match(text(join(root, 'src/App.tsx')), /<main[\s\S]*<h1[\s\S]*document\.title/)
  assert.doesNotMatch(text(join(root, 'src/App.tsx')), /AuthProvider|SocketProvider|fetch\(|<nav/i)
  assert.doesNotMatch(text(join(root, 'vite.config.ts')), /optionalAuthSdkFallback|optional-auth-sdk-fallback/)
  assert.deepEqual(JSON.parse(text(join(root, 'scripts/size-budget.json'))), {})
  assert.deepEqual(JSON.parse(text(join(root, 'scripts/import-cycles.json'))), {})
  assert.doesNotMatch(text(join(root, '.github/workflows/ci.yml')), /^  image-smoke:/m)
  assert.match(text(join(root, '.github/workflows/ci.yml')), /^  gate:/m)
}

try {
  const sourceConfig = text(join(repo, 'copier.yaml'))
  const config = text(join(source, 'copier.yaml'))
  for (const [key, expected] of Object.entries(help)) {
    assert.ok(sourceConfig.includes(`help: "${expected}"`), `source Copier help contract differs for ${key}`)
    assert.ok(config.includes(`help: "${expected}"`), `Copier help contract differs for ${key}`)
  }

  for (const provider of ['mock', 'ory', 'auth0', 'keycloak', 'cognito']) {
    for (const mocks of ['true', 'false']) {
      const name = `demo-${provider}-${mocks}`
      const { destination, result } = copy(name, {
        project_name: projectName,
        project_slug: 'profile-check',
        profile: 'demo',
        description: 'Custom profile test',
        port: 5174,
        api_url: apiUrl,
        auth_provider: provider,
        use_mocks: mocks,
      }, { quiet: false })
      fail(result, `could not render demo provider=${provider}, use_mocks=${mocks}`)
      assertDemo(destination, provider, mocks)
      const output = `${result.stdout}\n${result.stderr}`
      assert.ok(output.includes(startupBlock('demo', {
        projectName,
        destination,
        port: 5174,
        provider,
        mocks,
        apiUrl,
      })), `demo startup message differs for provider=${provider}, use_mocks=${mocks}`)
      assert.match(output, /Build and type generation use the bundled API snapshot and need no backend:/)
      assert.doesNotMatch(output, /Authentication: Disabled|Include MSW mocks/)
    }
  }

  for (const mocks of ['true', 'false']) {
    const { destination, result } = copy(`minimal-${mocks}`, {
      project_name: projectName,
      project_slug: 'profile-check',
      profile: 'minimal',
      description: 'Minimal profile test',
      port: 5174,
      api_url: apiUrl,
      use_mocks: mocks,
    }, { quiet: false })
    fail(result, `could not render minimal use_mocks=${mocks}`)
    assertMinimal(destination, mocks)
    const output = `${result.stdout}\n${result.stderr}`
    assert.ok(output.includes(startupBlock('minimal', {
      projectName,
      destination,
      port: 5174,
      mocks,
      apiUrl,
    })), `minimal startup message differs for use_mocks=${mocks}`)
    assert.match(output, /Build and type generation use the bundled API snapshot and need no backend:/)
    assert.doesNotMatch(output, /auth_provider|sign-in provider|Authentication: Disabled|Include MSW mocks/)
  }

  for (const [name, answers, expected] of [
    ['unknown-profile', { profile: 'viewer' }, /Invalid choice for 'profile'/],
    ['bad-provider', { profile: 'demo', auth_provider: 'none' }, /auth_provider/],
    ['minimal-provider', { profile: 'minimal', auth_provider: 'ory' }, /only supported by the demo profile/],
    ['low-port', { profile: 'minimal', port: 1023 }, /Port must be 1024-65535/],
    ['high-port', { profile: 'demo', port: 65536 }, /Port must be 1024-65535/],
  ]) {
    const { destination, result } = copy(name, { project_name: projectName, ...answers })
    assert.notEqual(result.status, 0, `${name} unexpectedly rendered`)
    assert.match(`${result.stdout}\n${result.stderr}`, expected, `${name} did not report its validation error`)
    assert.equal(statSync(destination, { throwIfNoEntry: false }), undefined, `${name} left output behind`)
  }

  for (const port of [1024, 65535]) {
    const { destination, result } = copy(`boundary-${port}`, {
      project_name: projectName, profile: 'minimal', port,
    })
    fail(result, `valid port boundary ${port} did not render`)
    assert.match(text(join(destination, 'vite.config.ts')), new RegExp(`port: ${port},`))
  }

  const other = copy('minimal-other-name', { project_name: "Bob's <Other>", profile: 'minimal' })
  fail(other.result, 'could not render a minimal project with a quoted name')
  assert.equal(JSON.parse(text(join(other.destination, 'tests/e2e/project-identity.json'))).projectName,
    "Bob's <Other>", 'minimal E2E identity does not follow project_name')

  // templatize.sh deletes its output directory, so it must refuse the source tree and its
  // parents. Only a throwaway project inside the temporary directory is ever targeted.
  const guardParent = join(temp, 'guard')
  const guardRoot = join(guardParent, 'project')
  mkdirSync(join(guardRoot, 'scripts'), { recursive: true })
  copyFileSync(join(repo, 'scripts/templatize.sh'), join(guardRoot, 'scripts/templatize.sh'))
  writeFileSync(join(guardRoot, 'sentinel'), 'keep\n')
  for (const target of [guardRoot, '.', 'scripts/..', guardParent]) {
    const guarded = spawnSync('bash', [join(guardRoot, 'scripts/templatize.sh'), target], {
      cwd: guardRoot, encoding: 'utf8', timeout: 30_000,
    })
    assert.notEqual(guarded.status, 0, `templatize accepted ${target}`)
    assert.match(guarded.stderr, /cannot be the runnable source root/, `no guard error for ${target}`)
    assert.equal(text(join(guardRoot, 'sentinel')), 'keep\n', `templatize deleted the source for ${target}`)
  }

  const occupied = join(temp, 'raw-existing')
  mkdirSync(occupied)
  writeFileSync(join(occupied, 'package.json'), '{}\n')
  const rawExisting = spawnSync('copier', ['copy', repo, occupied, '--defaults', '--trust', '--overwrite',
    '--skip-tasks', '--data', `project_name=${projectName}`], {
    cwd: repo, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1', TERM: 'dumb' }, timeout: 120_000,
  })
  assert.notEqual(rawExisting.status, 0, 'raw checkout copied into an existing directory')
  assert.ok(`${rawExisting.stdout}\n${rawExisting.stderr}`.includes(rawMessage), 'raw-source rejection message changed')
  assert.deepEqual(filesUnder(occupied), ['package.json'], 'raw-source rejection wrote into the destination')
  assert.equal(text(join(occupied, 'package.json')), '{}\n', 'raw-source rejection overwrote a file')

  const rawDestination = join(temp, 'raw-source')
  const raw = spawnSync('copier', ['copy', repo, rawDestination, '--defaults', '--trust', '--data', `project_name=${projectName}`], {
    cwd: repo,
    encoding: 'utf8',
    env: { ...process.env, NO_COLOR: '1', TERM: 'dumb' },
    timeout: 120_000,
  })
  assert.notEqual(raw.status, 0, 'raw runnable checkout unexpectedly copied')
  assert.ok(`${raw.stdout}\n${raw.stderr}`.includes(rawMessage), 'raw-source rejection message changed')
  assert.equal(statSync(rawDestination, { throwIfNoEntry: false }), undefined, 'raw-source rejection left output behind')

  console.log('Template output matrix passed: demo providers and MSW on/off, minimal MSW on/off, validation failures and port boundaries.')
} finally {
  rmSync(temp, { recursive: true, force: true })
}
