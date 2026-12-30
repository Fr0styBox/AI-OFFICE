import { describe, it, expect } from 'vitest'
import { patchTargets } from '../src/hooks/patchTargets.js'

const patch = (...body: string[]) => ['*** Begin Patch', ...body, '*** End Patch'].join('\n')

describe('patchTargets (C10)', () => {
  it('lists add, update, delete and both ends of a move', () => {
    const text = patch(
      '*** Add File: src/a.ts', '+x',
      '*** Update File: src/b.ts', '*** Move to: ../out/b.ts', '@@', '-a', '+b', ' c', '', '*** End of File',
      '*** Delete File: C:\\abs\\.env',
    )
    expect(patchTargets(text)).toEqual(['src/a.ts', 'src/b.ts', '../out/b.ts', 'C:\\abs\\.env'])
  })

  it('handles CRLF and a heredoc around the patch', () => {
    const text = `apply_patch <<'EOF'\r\n${patch('*** Add File: a b.txt', '+1').replace(/\n/g, '\r\n')}\r\nEOF`
    expect(patchTargets(text)).toEqual(['a b.txt'])
  })

  it('over-collects a header that looks like context instead of missing it', () => {
    expect(patchTargets(patch('*** Update File: a', '@@', ' *** Add File: .env'))).toEqual(['a', '.env'])
  })

  it('ignores header-like text that is an added line', () => {
    expect(patchTargets(patch('*** Add File: a', '+*** Add File: .env'))).toEqual(['a'])
  })

  it.each([
    ['empty', ''],
    ['no begin', '*** Add File: a\n+x\n*** End Patch'],
    ['no end', '*** Begin Patch\n*** Add File: a\n+x'],
    ['no file', patch()],
    ['unknown header', patch('*** Rename File: a')],
    ['stray line', patch('*** Add File: a', 'not prefixed')],
    ['empty path', patch('*** Add File: ')],
  ])('refuses a corrupt patch: %s', (_name, text) => {
    expect(() => patchTargets(text)).toThrow()
  })
})
