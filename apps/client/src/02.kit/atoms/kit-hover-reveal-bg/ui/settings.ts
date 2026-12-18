import type { InjectionKey, Ref } from 'vue'

export const hoverRevealEnabled: InjectionKey<Readonly<Ref<boolean>>> = Symbol('hoverRevealEnabled')
