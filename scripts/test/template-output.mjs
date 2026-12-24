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
import { startupBlock } from './template-output-startup.mjs'

const repo = resolve(import.meta.dirname, '../..')
if (process.argv[2] === '--update-answers') {
  const result = spawnSync('uv', ['run', '--with', 'pyyaml', 'python', join(import.meta.dirname, 'copier-answers.py'), ...process.argv.slice(3)], {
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
const oryHostedUiHelp = "Use Ory's hosted login UI? Turn off to use local sign-in and invitation activation. Public signup is available only when you enable local registration."
const sessionChangeGuidance = 'Activation stops if another tab replaces the temporary recovery session. The current sign-in and organization selection stay intact. If the password was saved, sign in with the saved password. Otherwise, open a new invitation or contact the operator. A cleanup retry checks the original session first and cannot sign out its replacement. Password setup is not replayed during cleanup retry.'
const csrfReplacementGuidance = 'If Kratos rejects a password because the CSRF cookie changed, the app automatically requests a new password form. If that request temporarily fails, select Retry loading password form. Enter your new password again and submit it on the fresh form. The app never resubmits your password automatically. If the session has ended, is no longer privileged, or the flow has expired, ask the operator for a new invitation. Re-reading the refused settings flow cannot recover it.'
const help = {
  profile: 'Choose a project profile. demo includes a protected example app with sign-in, seeded API mocks, realtime, Docker and DevSpace. minimal includes a public home page and development tools without authentication, demo features or deployment files.',
  auth_provider: 'Choose the development sign-in provider for the protected demo. mock provides local sign-in. ory, auth0, keycloak and cognito require their SDK and public configuration for live sign-in. Configure production authentication separately.',
  ory_hosted_ui: oryHostedUiHelp,
  ory_registration_enabled: 'Enable public registration in local Ory deployments? New local Ory deployments default to invitation-only.',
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
  // Switching minimal to demo trips both ratchet gates, so every guide about answers says so.
  for (const guide of expected.profile === 'demo' ? ['CONFIGURATION-GUIDE.md', 'INSTANCES.md'] : ['CONFIGURATION-GUIDE.md']) {
    assert.match(text(join(root, guide)),
      /Switching from `minimal` to `demo`[^\n]*size budget[^\n]*import cycle[^\n]*generate a new `demo` project/,
      `missing minimal-to-demo note in ${expected.profile} ${guide}`)
  }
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

function assertDemo(root, provider, mocks, hostedUi = 'true', port = 5174, registrationEnabled = 'false') {
  const description = 'Custom profile test'
  assertCommon(root, { profile: 'demo', slug: 'profile-check', description, port, apiUrl, mocks })
  const packageJson = JSON.parse(text(join(root, 'package.json')))
  const env = text(join(root, '.env.development'))
  assert.match(env, new RegExp(`^VITE_AUTH_PROVIDER=${provider}$`, 'm'))
  assert.match(env, new RegExp(`^VITE_WS_URL=${apiUrl}$`, 'm'))
  assert.match(env, new RegExp(`^VITE_ORY_HOSTED_UI=${hostedUi}$`, 'm'))
  // Ticket 123: only Ory projects install the SDK, at exactly the pinned version.
  assert.equal(packageJson.dependencies['@ory/client-fetch'], provider === 'ory' ? '1.22.66' : undefined)
  assert.equal(packageJson.devDependencies['@ory/client-fetch'], undefined)
  assert.match(env, new RegExp(`^VITE_ORY_REGISTRATION_ENABLED=${registrationEnabled}$`, 'm'))
  assert.ok(packageJson.scripts['test:e2e:ory'])
  assert.ok(packageJson.scripts['test:integration'])
  assert.ok(packageJson.scripts['docker:dev'])
  assert.ok(packageJson.dependencies['socket.io-client'])
  assert.ok(packageJson.devDependencies['@faker-js/faker'])
  for (const rel of ['src/auth', 'src/features', 'src/realtime', 'docker/Dockerfile', 'devspace.yaml', 'playwright.integration.config.ts']) {
    assert.ok(filesUnder(root).some((path) => path === rel || path.startsWith(`${rel}/`)), `demo missing ${rel}`)
  }
  assert.match(text(join(root, 'src/features/auth/ProtectedRoute.tsx')), /Navigate to="\/login"/)
  assert.match(text(join(root, 'vite.config.ts')), /react-template-optional-auth-sdk-fallback/)
  if (provider === 'ory') {
    const answers = text(join(root, '.copier-answers.yml'))
    assert.match(answers, new RegExp(`^ory_hosted_ui: ${hostedUi}$`, 'm'))
    if (hostedUi === 'false') {
      assert.match(answers, new RegExp(`^ory_registration_enabled: ${registrationEnabled}$`, 'm'))
      const guide = text(join(root, 'CONFIGURATION-GUIDE.md')).replace(/\s+/g, ' ')
      assert.ok(guide.includes('With Ory, `false` selects local sign-in and invitation activation. Public signup requires `VITE_ORY_REGISTRATION_ENABLED=true`'))
      assert.ok(guide.includes('Exact `true` enables public registration on local Ory screens'))
      assert.ok(guide.includes(sessionChangeGuidance))
      assert.ok(guide.includes(csrfReplacementGuidance))
    }
  }
}

function assertMinimal(root, mocks, port = 5174) {
  const description = 'Minimal profile test'
  assertCommon(root, { profile: 'minimal', slug: 'profile-check', description, port, apiUrl, mocks })
  const packageJson = JSON.parse(text(join(root, 'package.json')))
  const files = filesUnder(root)
  const env = text(join(root, '.env.development'))
  assert.doesNotMatch(env, /^VITE_(?:AUTH_PROVIDER|ORY_HOSTED_UI|ORY_REGISTRATION_ENABLED|WS_URL)=/m)
  assert.equal(packageJson.dependencies['@ory/client-fetch'], undefined)
  assert.equal(packageJson.devDependencies['@ory/client-fetch'], undefined)
  assert.equal(packageJson.scripts['check:ory-sdk-types'], undefined)
  assert.equal(packageJson.scripts['test:e2e:ory'], undefined)
  assert.doesNotMatch(text(join(root, 'src/main.tsx')), /ory/i)
  assert.doesNotMatch(text(join(root, 'playwright.config.ts')), /ory/i)
  assert.doesNotMatch(text(join(root, 'scripts/ci-local.sh')), /Ory flows|test:e2e:ory/)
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
    'src/test/ory.tsx', 'src/mocks/fixtures', 'tests/e2e/ory.spec.ts', 'tests/e2e/ory-rejected-login.spec.ts',
    'scripts/ory-sdk-types.mjs',
  ]) assert.ok(!files.some((path) => path === rel || path.startsWith(`${rel}/`)), `minimal contains ${rel}`)
  assert.ok(files.includes('src/components/shared/ErrorBoundary.tsx'))
  assert.ok(files.includes('src/components/ui/button.tsx'))
  assert.ok(files.includes('scripts/test/playwright-server.test.mjs'))
  assert.ok(files.includes('src/mocks/handlers/index.ts'))
  assert.ok(files.includes('.husky/pre-commit'), 'minimal lost the pre-commit hook')
  assert.match(text(join(root, 'src/mocks/handlers/index.ts')), /RequestHandler\[\]\s*=\s*\[\]/)
  assert.match(text(join(root, 'README.md')), /Minimal React project/)
  // Root guides must not describe auth, demo data or modules this profile does not ship.
  // UX-CONVENTIONS.md is a harness file that both profiles keep byte-for-byte.
  const guides = files.filter((file) => !file.includes('/') && file.endsWith('.md') && file !== 'UX-CONVENTIONS.md')
  for (const path of guides) {
    assert.doesNotMatch(text(join(root, path)),
      /mock auth|mock sign-in|demo auth|faker|seeded|demo data with|src\/api\/types\.ts|fetchApi|src\/hooks|src\/mocks\/factories|src\/features\/(?:\*|users|organizations)|DeleteConfirmDialog|DataTable|UploadDialog|users-create|tests\/e2e\/(?:users|accessibility)\.spec/i,
      `demo-only statement in minimal ${path}`)
  }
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
  const sourceGuide = text(join(repo, 'CONFIGURATION-GUIDE.md'))
  assert.ok(sourceConfig.includes('default: true\n  when: "{{ profile == \'demo\' and auth_provider == \'ory\' }}"'))
  assert.ok(sourceConfig.includes('default: false\n  when: "{{ profile == \'demo\' and auth_provider == \'ory\' and not ory_hosted_ui }}"'))
  assert.ok(sourceGuide.includes('| `VITE_ORY_HOSTED_UI` | `true` | With Ory, `false` selects local sign-in and invitation activation. Public signup requires `VITE_ORY_REGISTRATION_ENABLED=true` | <!-- demo-row -->'))
  assert.ok(sourceGuide.includes('| `VITE_ORY_REGISTRATION_ENABLED` | `false` | Exact `true` enables public registration on local Ory screens | <!-- demo-row -->'))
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

  for (const [name, answers, registration] of [
    ['demo-ory-local', {}, 'false'],
    ['demo-ory-registration-enabled', { ory_registration_enabled: 'true' }, 'true'],
  ]) {
    const { destination, result } = copy(name, {
      project_name: projectName,
      project_slug: 'profile-check',
      profile: 'demo',
      description: 'Custom profile test',
      port: 5174,
      api_url: apiUrl,
      auth_provider: 'ory',
      ory_hosted_ui: 'false',
      ...answers,
      use_mocks: 'true',
    }, { quiet: false })
    fail(result, `could not render ${name}`)
    assertDemo(destination, 'ory', 'true', 'false', 5174, registration)
    assert.ok(`${result.stdout}\n${result.stderr}`.includes(startupBlock('demo', {
      projectName, destination, port: 5174, provider: 'ory', hostedUi: 'false', mocks: 'true', apiUrl,
    })), `demo startup message differs for ${name}`)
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
