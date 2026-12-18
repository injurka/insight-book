import { mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import Step from './onboarding-step-0-hook.vue'

vi.mock('vue-i18n', () => ({ useI18n: () => ({ t: (key: string) => key }) }))

it('advances once when clicking the text inside the first action', async () => {
  const wrapper = mount(Step, { global: { stubs: { Icon: true } } })
  await wrapper.get('button.hint-action span').trigger('click')
  expect(wrapper.emitted('next')).toHaveLength(1)
  wrapper.unmount()
})
