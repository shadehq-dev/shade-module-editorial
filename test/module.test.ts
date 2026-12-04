import { fileURLToPath } from 'node:url'
import { checkModuleTexts, validateModule } from '@shadestack/module-sdk/testing'
import { describe, expect, it } from 'vitest'
import editorial from '../module.ts'

describe('editorial manifest', () => {
  it('passes the loader checks', () => {
    expect(() => validateModule(editorial)).not.toThrow()
  })

  it('keeps releases from the AI and from plugins, and gives the AI only its tools\' actions', () => {
    expect(editorial.permissions?.actions).toMatchObject({
      'editorial.releases.read': ['never-package', 'never-ai'],
      'editorial.releases.manage': ['never-package', 'never-ai']
    })
    expect(editorial.permissions?.grants?.ai).toEqual(['editorial.ai.read', 'editorial.ai.write'])
    // Nothing that schedules, approves, publishes, manages releases or marks translations done.
    expect(editorial.mcp?.tools.map(tool => tool.spec.name).sort()).toEqual([
      'editorial_add_comment',
      'editorial_list_comment_threads',
      'editorial_list_outdated_translations',
      'editorial_list_releases',
      'editorial_list_review_requests',
      'editorial_list_schedules',
      'editorial_submit_for_review'
    ])
  })

  it('has its texts in English and Dutch: admin texts, labels and error messages', () => {
    expect(checkModuleTexts(editorial, fileURLToPath(new URL('..', import.meta.url)))).toEqual([])
  })
})
