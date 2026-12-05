import { expect, it } from 'vitest'
import { readContactRole, writeContactRole } from './contact-role'
it('edits the introductory role without replacing advanced instructions or changing CRLFs', () => {
  const rules = '## Never\r\n\r\n- Keep the original instructions.\r\n'
  const original = `# Rowan\r\n\r\nReviews old copy.\r\n\r\n${rules}`
  expect(writeContactRole(original, 'Rowan', 'Reviews new copy.')).toBe(
    `# Rowan\r\n\r\nReviews new copy.\r\n\r\n${rules}`
  )
  const noIntro = `# Rowan\r\n\r\n${rules}`
  const added = writeContactRole(noIntro, 'Rowan', '# Editorial')
  expect(readContactRole(added)).toBe('# Editorial')
  expect(added.endsWith(rules)).toBe(true)
  expect(readContactRole(writeContactRole(added, 'Rowan', ''))).toBe('')
})
