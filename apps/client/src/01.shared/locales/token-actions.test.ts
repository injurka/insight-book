import { tokenActions } from '@injurka/insight-book-contracts'
import { expect, it } from 'vitest'
import en from './en.json'
import ru from './ru.json'
import zh from './zh.json'

for (const [locale, messages] of Object.entries({ en, ru, zh })) {
  it(`labels every built-in token charge in ${locale}`, () => {
    for (const action of tokenActions) {
      const label = messages.settings.actions[action]
      expect(label?.trim(), action).toBeTruthy()
      expect(label).not.toBe(action)
    }
  })
}
