import type { Meta, StoryObj } from '@storybook/vue3'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { ref } from 'vue'
import KitDialog from './kit-dialog.vue'

const meta: Meta<typeof KitDialog> = {
  title: 'Kit/KitDialog',
  component: KitDialog,
  args: { visible: true, title: 'Edit title' },
  render: args => ({
    components: { KitDialog },
    setup: () => ({ args, open: ref(args.visible) }),
    template: `
      <button @click="open = true">Open</button>
      <KitDialog v-model:visible="open" :title="args.title" :minimizable="false">
        <input aria-label="Title">
        <button @click="open = false">Done</button>
      </KitDialog>
    `,
  }),
}

export default meta
type Story = StoryObj<typeof meta>

export const InitiallyVisible: Story = {
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    await waitFor(() => expect(body.getByRole('textbox')).toHaveFocus())
    await userEvent.tab()
    await expect(body.getByRole('button', { name: 'Done' })).toHaveFocus()
    await userEvent.tab()
    await expect(body.getByRole('button', { name: 'Close' })).toHaveFocus()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(body.queryByRole('dialog')).toBeNull())
    const opener = body.getByRole('button', { name: 'Open' })
    await userEvent.click(opener)
    await waitFor(() => expect(body.getByRole('textbox')).toHaveFocus())
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(opener).toHaveFocus())
  },
}
