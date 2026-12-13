import { describe, expect, it } from 'vitest'
import { soulDescription, starterSoul } from '../bot-soul'
import {
  applyStructuredRoleFields,
  parseStructuredRoleSoul,
  serializeStructuredRoleSoul
} from './structured-role-soul'

describe('structured-role-soul', () => {
  it('round-trips structured English and Chinese fields losslessly and stays compatible with soulDescription', () => {
    const enSoul = serializeStructuredRoleSoul({
      name: 'Security Reviewer',
      summary: 'Audits diffs for auth boundaries, injection risks, and missing tests.',
      specialties: ['Security boundaries', 'Static analysis', 'Regression triage'],
      deliveryRules: [
        'Lead with pass/fail verdict and exact file/line references.',
        'Mark unverified paths explicitly.'
      ],
      boundaries: [
        'Do not edit workspace files.',
        'Do not rely on cross-room long-term bot memory.'
      ],
      readOnly: true,
      headingLocale: 'en'
    })

    expect(soulDescription(enSoul)).toBe(
      'Audits diffs for auth boundaries, injection risks, and missing tests.'
    )
    const parsedEn = parseStructuredRoleSoul(enSoul)
    expect(parsedEn).toMatchObject({
      name: 'Security Reviewer',
      summary: 'Audits diffs for auth boundaries, injection risks, and missing tests.',
      specialties: ['Security boundaries', 'Static analysis', 'Regression triage'],
      deliveryRules: [
        'Lead with pass/fail verdict and exact file/line references.',
        'Mark unverified paths explicitly.'
      ],
      boundaries: [
        'Do not edit workspace files.',
        'Do not rely on cross-room long-term bot memory.'
      ],
      readOnly: true,
      customSections: [],
      headingLocale: 'en'
    })
    expect(serializeStructuredRoleSoul(parsedEn)).toBe(enSoul)

    const zhSoul = serializeStructuredRoleSoul({
      name: '架构主审',
      summary: '负责系统边界拆解、契约审签与跨模块一致性核查。',
      specialties: ['状态机建模', '契约设计'],
      deliveryRules: ['首句先给结论，再给实证锚点。'],
      boundaries: ['不修改工作区文件，不依赖跨群长期记忆。'],
      readOnly: true,
      headingLocale: 'zh'
    })

    expect(soulDescription(zhSoul)).toBe('负责系统边界拆解、契约审签与跨模块一致性核查。')
    const parsedZh = parseStructuredRoleSoul(zhSoul)
    expect(parsedZh.headingLocale).toBe('zh')
    expect(parsedZh.readOnly).toBe(true)
    expect(parsedZh.specialties).toEqual(['状态机建模', '契约设计'])
    expect(serializeStructuredRoleSoul(parsedZh)).toBe(zhSoul)
  })

  it('preserves hand-written custom sections, nested headings, code fences, and CRLF endings across edits', () => {
    const customBlock = [
      '## Project Conventions',
      '',
      'Always inspect `openspec/specs/` before reviewing RPC changes.',
      '',
      '### Checklist Example',
      '',
      '```markdown',
      '## Specialties',
      '- Not a managed heading because it is inside a fence',
      '```',
      '',
      '## Never',
      '',
      '- Never bypass `lazyZodSchema`.'
    ].join('\r\n')

    const original = [
      '# Rowan',
      '',
      'Reviews backend architecture and schema contracts.',
      '',
      '## Specialties',
      '',
      '- TypeScript contracts',
      '',
      customBlock,
      ''
    ].join('\r\n')

    const updated = applyStructuredRoleFields(original, {
      summary: 'Reviews backend architecture, schema contracts, and migrations.',
      readOnly: true
    })

    expect(updated.includes('\r\n')).toBe(true)
    expect(updated).toContain('Reviews backend architecture, schema contracts, and migrations.')
    expect(updated).toContain('## Access\r\n\r\n- Read-only review (no workspace writes)')
    expect(updated).toContain(customBlock)

    const reparsed = parseStructuredRoleSoul(updated)
    expect(reparsed.readOnly).toBe(true)
    expect(reparsed.specialties).toEqual(['TypeScript contracts'])
    expect(reparsed.customSections).toEqual([
      {
        heading: '## Project Conventions',
        body: [
          'Always inspect `openspec/specs/` before reviewing RPC changes.',
          '',
          '### Checklist Example',
          '',
          '```markdown',
          '## Specialties',
          '- Not a managed heading because it is inside a fence',
          '```'
        ].join('\n')
      },
      {
        heading: '## Never',
        body: '- Never bypass `lazyZodSchema`.'
      }
    ])

    // Toggling readOnly back to false removes the read-only access section while preserving custom content.
    const writableAgain = applyStructuredRoleFields(updated, { readOnly: false })
    expect(parseStructuredRoleSoul(writableAgain).readOnly).toBe(false)
    expect(writableAgain).toContain(customBlock)
  })

  it('handles starterSoul placeholder, markdown-prefixed summaries, and extra intro blocks safely', () => {
    const starterParsed = parseStructuredRoleSoul(starterSoul('Ada'))
    expect(starterParsed.name).toBe('Ada')
    expect(starterParsed.summary).toBe('')
    expect(starterParsed.readOnly).toBe(false)

    const escaped = serializeStructuredRoleSoul({
      name: 'Ada',
      summary: '# Editorial lead for release notes',
      specialties: [],
      deliveryRules: [],
      boundaries: [],
      readOnly: false
    })
    expect(parseStructuredRoleSoul(escaped).summary).toBe('# Editorial lead for release notes')

    const withExtraIntro = [
      '# Ada',
      '',
      'Primary release editor.',
      '',
      '> Keep tone calm and factual.',
      '',
      '## Custom Notes',
      '',
      'Preserved verbatim.'
    ].join('\n')

    const edited = applyStructuredRoleFields(withExtraIntro, {
      summary: 'Primary release and changelog editor.'
    })
    expect(edited).toContain('Primary release and changelog editor.')
    expect(edited).toContain('> Keep tone calm and factual.')
    expect(edited).toContain('## Custom Notes\n\nPreserved verbatim.')
  })
})
