import { reactive, readonly } from 'vue'

export interface ConfirmOptions {
  title?: string
  message: string
  confirmLabel?: string
  cancelLabel?: string
  variant?: 'primary' | 'danger'
}

interface ConfirmState {
  open: boolean
  title: string
  message: string
  confirmLabel: string
  cancelLabel: string
  variant: 'primary' | 'danger'
}

const state = reactive<ConfirmState>({
  open: false,
  title: 'Подтвердите действие',
  message: '',
  confirmLabel: 'Подтвердить',
  cancelLabel: 'Отмена',
  variant: 'primary',
})

let pendingResolve: ((accepted: boolean) => void) | null = null

export function useConfirm() {
  function confirm(options: ConfirmOptions | string): Promise<boolean> {
    if (pendingResolve) {
      pendingResolve(false)
      pendingResolve = null
    }

    const resolved: ConfirmOptions = typeof options === 'string'
      ? { message: options }
      : options

    state.title = resolved.title ?? 'Подтвердите действие'
    state.message = resolved.message
    state.confirmLabel = resolved.confirmLabel ?? 'Подтвердить'
    state.cancelLabel = resolved.cancelLabel ?? 'Отмена'
    state.variant = resolved.variant ?? 'primary'
    state.open = true

    return new Promise<boolean>((resolve) => {
      pendingResolve = resolve
    })
  }

  function settle(accepted: boolean) {
    state.open = false
    const resolve = pendingResolve
    pendingResolve = null
    resolve?.(accepted)
  }

  return {
    state: readonly(state),
    confirm,
    accept: () => settle(true),
    cancel: () => settle(false),
  }
}
