import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const UI_DIR = path.resolve(__dirname, '..')
const CLEAN_DIGESTS: Record<string, string> = {
  'alert-dialog.tsx': '6373bfde7c3f881f61d6738bbc0c0244db68a0c536cc52ba9561504153b501c7',
  'avatar.tsx': 'ba72c7da9b90f7140eb49fbacf8a4ac06ef2405b6e9d424e01f23aeaf053df14',
  'badge.tsx': '123476efee862221485794094a50b0ff7f6d60bb5c2e126736648b8e6a4299a3',
  'button.tsx': '99a7bf7bd3bd34678ffc3c730065a0ae599e645a32f253f1e133e4cfcc4e7f7c',
  'card.tsx': '2994a15a6a42d03d81762dfe0e71753a5f499d953b59723170288b8090d1644e',
  'dialog.tsx': '6b08c681d2b7500c3f3514de4718e4bc9021fcf7df9708f653fd7068a52121f4',
  'dropdown-menu.tsx': 'a8bd9313aa720a49f4c686223387b67f3df572a6fd3d1d8402f4e7e332c275ac',
  'form.tsx': 'bfefc40fbdff72e967708a0c3d53d97bc48b0da0a21e1c3d8dd581e0e8ee8eb0',
  'input.tsx': '45385a74b88b217266e3eae8d31eac66e2d3b1dbbff12dafb91c244a073f30f3',
  'label.tsx': 'ea2c22e439c9a86ad4f894e71e66d6de8be937c6822b7e1f524cb1c126508490',
  'select.tsx': '3ca30c8ebf21a91b10466a1e46c845dad157156d57496edf8c4eababe3d54ca7',
  'separator.tsx': 'ed458d8e86b1de7fe53b9e735455f499121b543e1467e7f1163007f0794be023',
  'sheet.tsx': '4dbf777c8dce38f3429a883cbf4811d5400b4f08d840f2c4782e9e05a4d2a606',
  'skeleton.tsx': 'e1bbbdb16d4c84c55702c3cb5e0c70eb7d4436bc64bb2a79202ad05842ce1c7d',
  'sonner.tsx': 'e54b06437757ada3e0342230987217e4a972961ae4885ea2e96c2d8d820c7047',
  'table.tsx': '82edc6dcdadc8253882c303632867a67ca02969b05d6f8d6b1ab6891c49d434c',
  'tabs.tsx': 'abaf584d1bea3f754fef5b68b7c7eb8d7bc7423329f63aa2b3ece08c54240f4b',
  'textarea.tsx': 'f014ecdc9ac26f939dbaa7399724fa97676da63706c45df6d741135007ba8efc',
}

const TYPE_PATCHES = {
  'dropdown-menu.tsx': {
    marker:
      '// shadcn-patch(exactOptionalPropertyTypes): assertion keeps uncontrolled undefined unchanged at runtime.',
    line: 'checked={checked as NonNullable<typeof checked>}',
    registryLine: 'checked={checked}',
  },
  'sonner.tsx': {
    marker:
      '// shadcn-patch(exactOptionalPropertyTypes): defaulted theme is defined; assertion only narrows the type.',
    line: "theme={theme as NonNullable<ToasterProps['theme']>}",
    registryLine: "theme={theme as ToasterProps['theme']}",
  },
}

const FORM_ROLES = [
  [
    'FormLabel',
    "className={cn(error && 'text-destructive-text', className)}",
    "className={cn(error && 'text-destructive', className)}",
  ],
  [
    'FormMessage',
    "className={cn('text-sm font-medium text-destructive-text', className)}",
    "className={cn('text-sm font-medium text-destructive', className)}",
  ],
] as const

type Sources = Record<string, string>

function readSources(): Sources {
  return Object.fromEntries(
    readdirSync(UI_DIR)
      .filter((file) => file.endsWith('.tsx'))
      .map((file) => [file, readFileSync(path.join(UI_DIR, file), 'utf-8')])
  )
}

function occurrences(source: string, value: string): number {
  return source.split(value).length - 1
}

function normalizeTypePatch(file: string, source: string, problems: string[]): string {
  const patch = TYPE_PATCHES[file as keyof typeof TYPE_PATCHES]
  if (!patch) {
    if (
      source.includes('shadcn-patch(exactOptionalPropertyTypes):') ||
      source.includes(' as NonNullable<')
    ) {
      problems.push(`${file}: unexpected exactOptionalPropertyTypes patch`)
    }
    return source
  }

  const lines = source.split('\n')
  const patchIndexes = lines.flatMap((line, index) => (line.trim() === patch.line ? [index] : []))
  const markerIndexes = lines.flatMap((line, index) =>
    line.trim().startsWith('// shadcn-patch(exactOptionalPropertyTypes):') ? [index] : []
  )
  if (patchIndexes.length !== 1)
    problems.push(`${file}: expected one exact type-only patch line, found ${patchIndexes.length}`)
  if (markerIndexes.length !== 1)
    problems.push(`${file}: expected one exact patch marker, found ${markerIndexes.length}`)
  if (patchIndexes.length !== 1 || markerIndexes.length !== 1) return source

  const index = patchIndexes[0]
  if (lines[index - 1]?.trim() !== patch.marker || markerIndexes[0] !== index - 1) {
    problems.push(`${file}: patch marker must be immediately above its changed line`)
    return source
  }

  const indentation = lines[index].match(/^\s*/)?.[0] ?? ''
  lines.splice(index - 1, 2, `${indentation}${patch.registryLine}`)
  return lines.join('\n')
}

function verifySources(sources: Sources): string[] {
  const problems: string[] = []
  const expectedFiles = Object.keys(CLEAN_DIGESTS).sort()
  if (JSON.stringify(Object.keys(sources).sort()) !== JSON.stringify(expectedFiles)) {
    problems.push('registry file membership does not match the exact 18-file inventory')
  }

  for (const file of expectedFiles) {
    let source = sources[file]
    if (source === undefined) {
      problems.push(`${file}: missing primitive`)
      continue
    }

    if (file === 'form.tsx') {
      for (const [name, projectLine, registryLine] of FORM_ROLES) {
        const count = occurrences(source, projectLine)
        if (count !== 1) {
          problems.push(`form.tsx: expected one ${name} colour-role substitution, found ${count}`)
        } else {
          source = source.replace(projectLine, registryLine)
        }
      }
    }

    source = normalizeTypePatch(file, source, problems)
    const digest = createHash('sha256').update(source).digest('hex')
    if (digest !== CLEAN_DIGESTS[file]) problems.push(`${file}: registry digest mismatch`)
  }

  return problems
}

describe('shadcn registry parity', () => {
  it('matches all 18 current CLI outputs after Biome and the recorded exceptions', () => {
    expect(verifySources(readSources())).toEqual([])
  })

  it('rejects file, registry, colour-role, and type-patch drift', () => {
    const original = readSources()
    const avatarRemoved = { ...original }
    delete avatarRemoved['avatar.tsx']
    expect(verifySources(avatarRemoved)).toContain(
      'registry file membership does not match the exact 18-file inventory'
    )

    const button = original['button.tsx'] ?? ''
    const changedButton = button.replace('h-10 px-4 py-2', 'h-10 px-5 py-2')
    expect(verifySources({ ...original, 'button.tsx': changedButton })).toContain(
      'button.tsx: registry digest mismatch'
    )

    const form = original['form.tsx'] ?? ''
    const missingLabelRole = form.replace(FORM_ROLES[0][1], FORM_ROLES[0][2])
    expect(verifySources({ ...original, 'form.tsx': missingLabelRole })).toContain(
      'form.tsx: expected one FormLabel colour-role substitution, found 0'
    )
    const changedBesideRole = form.replace(
      FORM_ROLES[0][1],
      FORM_ROLES[0][1].replace("'text-destructive-text'", "'text-destructive-text underline'")
    )
    expect(verifySources({ ...original, 'form.tsx': changedBesideRole })).toContain(
      'form.tsx: expected one FormLabel colour-role substitution, found 0'
    )

    const dropdown = original['dropdown-menu.tsx'] ?? ''
    const patch = TYPE_PATCHES['dropdown-menu.tsx']
    const missingMarker = dropdown.replace(`${patch.marker}\n`, '')
    expect(verifySources({ ...original, 'dropdown-menu.tsx': missingMarker })).toContain(
      'dropdown-menu.tsx: expected one exact patch marker, found 0'
    )
    const alteredPatch = dropdown.replace(patch.line, 'checked={Boolean(checked)}')
    expect(verifySources({ ...original, 'dropdown-menu.tsx': alteredPatch })).toContain(
      'dropdown-menu.tsx: expected one exact type-only patch line, found 0'
    )
  })

  it.each<[string, string, (source: string) => string, string]>([
    [
      'a marker separated from its patch line',
      'dropdown-menu.tsx',
      (source) => {
        const { marker } = TYPE_PATCHES['dropdown-menu.tsx']
        return source.replace(`${marker}\n`, `${marker}\n\n`)
      },
      'dropdown-menu.tsx: patch marker must be immediately above its changed line',
    ],
    [
      'a type patch in an unlisted file',
      'button.tsx',
      (source) => `${source}const patched = value as NonNullable<typeof value>\n`,
      'button.tsx: unexpected exactOptionalPropertyTypes patch',
    ],
    [
      'a reverted FormMessage colour role',
      'form.tsx',
      (source) => source.replace(FORM_ROLES[1][1], FORM_ROLES[1][2]),
      'form.tsx: expected one FormMessage colour-role substitution, found 0',
    ],
    [
      'a misplaced colour substitution',
      'form.tsx',
      (source) => `${source.replace(FORM_ROLES[0][1], FORM_ROLES[0][2])}${FORM_ROLES[0][1]}\n`,
      'form.tsx: registry digest mismatch',
    ],
    [
      'a missing sonner marker',
      'sonner.tsx',
      (source) => source.replace(`${TYPE_PATCHES['sonner.tsx'].marker}\n`, ''),
      'sonner.tsx: expected one exact patch marker, found 0',
    ],
  ])('rejects %s', (_name, file, mutate, problem) => {
    const original = readSources()
    const source = original[file] ?? ''
    const mutated = mutate(source)
    expect(mutated).not.toBe(source)
    expect(verifySources({ ...original, [file]: mutated })).toContain(problem)
  })
})
