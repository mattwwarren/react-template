import { spawnSync } from 'node:child_process'
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const ROOT = resolve(__dirname, '../../..')
let project = ''

/** This project as a provider other than Ory generates it: no SDK declared or installed. */
beforeAll(() => {
  project = mkdtempSync(join(tmpdir(), 'ory-sdk-free-'))
  for (const path of ['scripts/ory-sdk-types.mjs', 'tests/types', 'src', 'tsconfig.app.json']) {
    cpSync(join(ROOT, path), join(project, path), { recursive: true })
  }
  const manifest = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
  delete manifest.dependencies['@ory/client-fetch']
  writeFileSync(join(project, 'package.json'), JSON.stringify(manifest))
  mkdirSync(join(project, 'node_modules'))
  for (const name of readdirSync(join(ROOT, 'node_modules'))) {
    if (name !== '@ory') {
      symlinkSync(join(ROOT, 'node_modules', name), join(project, 'node_modules', name))
    }
  }
})

afterAll(() => {
  rmSync(project, { recursive: true, force: true })
})

function run(mode: '--check' | '--write') {
  return spawnSync(process.execPath, ['scripts/ory-sdk-types.mjs', mode], {
    cwd: project,
    encoding: 'utf8',
  })
}

describe('Ory SDK type script without the SDK', () => {
  it('checks the fallback alone and says the drift comparison was skipped', () => {
    const result = run('--check')

    expect(result.stderr).toBe('')
    expect(result.stdout).toMatch(/drift comparison was skipped/i)
    expect(result.status).toBe(0)
  }, 60_000)

  it('refuses to regenerate and names the install command', () => {
    const result = run('--write')

    expect(result.stderr).toContain('npm install --save-exact @ory/client-fetch@1.22.66')
    expect(result.status).toBe(1)
  }, 60_000)
})
