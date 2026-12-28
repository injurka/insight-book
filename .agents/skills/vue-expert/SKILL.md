---
name: vue-expert
description: "Vue 3 и Vite в Insight Book. Применяй для SFC, props и событий, composables, реактивности Pinia, жизненного цикла, смены маршрута и очистки асинхронных эффектов."
---

# Vue в клиенте

Сначала выбери владельца поведения по [правилам клиента](../client-rules/SKILL.md). Проверь установленную версию пакета и соседний рабочий пример. Здесь Vue Router с явной регистрацией маршрутов и Vite. Для спорного поведения API сверь официальную документацию с версией workspace.

## Определи интерфейс компонента

- Для SFC используй `<script setup lang="ts">`. При наличии входных свойств объявляй именованный `interface Props` и `defineProps<Props>()`. Типизируй `defineEmits` и слоты, когда передаёшь данные через них. Для управляемого значения используй принятый в компоненте `defineModel` или пару свойства и события.
- Типы DTO бери из контракта, доменные типы из модели владельца. Оставляй форму представления рядом с её UI. Наружу экспортируй только нужные имена через публичный вход среза.
- Для DOM и дочерних компонентов используй `useTemplateRef`. Учитывай отсутствие узла до mount, при `v-if` и после unmount. Для измерения обновлённого DOM дождись `nextTick` или выбери `flush: 'post'`.
- Стили компонента держи локальными. По умолчанию используй `<style scoped lang="scss">` и принятые переменные темы. Для текста используй `useI18n` и обнови соответствующие ключи в `01.shared/locales/{en,ru,zh}.json`. Проверь множественное число и длинные строки. Для иконок используй `@iconify/vue` по образцу соседних компонентов. Для визуальных примитивов см. [Atomic Design](../insight-book-atomic-design/SKILL.md).

```vue
<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import { KitBtn } from '~/02.kit/atoms/kit-btn/ui'
import { KitInput } from '~/02.kit/atoms/kit-input/ui'

interface Props {
  label: string
  submitLabel: string
  pending: boolean
}

const props = defineProps<Props>()
const emit = defineEmits<{ submit: [text: string] }>()

const inputId = useId()
const draft = ref<string | number | null>('')
const text = computed(() => String(draft.value ?? '').trim())

function submit() {
  if (text.value && !props.pending)
    emit('submit', text.value)
}
</script>

<template>
  <form @submit.prevent="submit">
    <label :for="inputId">{{ props.label }}</label>
    <KitInput :id="inputId" v-model="draft" :disabled="props.pending" />
    <KitBtn type="submit" :loading="props.pending" :disabled="!text">
      {{ props.submitLabel }}
    </KitBtn>
  </form>
</template>
```

В примере форма владеет черновиком, родитель передаёт локализованные подписи и `pending`, обрабатывает `submit` и решает, когда сбросить ввод. Для обращения к настоящему DOM-узлу, например `<form ref="form">`, используй `const form = useTemplateRef<HTMLFormElement>('form')`. Не считай, что ссылка на компонент автоматически даёт его внутреннее поле.

## Выбери время жизни

| Что хранится | Где и как |
| --- | --- |
| Фокус, открытие панели, неподтверждённая правка | `ref` внутри компонента. Явно определи сброс при смене идентификатора. Не затирай ввод очередным refetch. |
| Производное значение | Чистый `computed`. При работе с Pinia возьми реактивные поля через `storeToRefs`, действия вызывай на сторе. |
| Состояние сценария между представлениями | Модель среза или стор с определёнными точками инициализации и очистки. Учитывай несколько экземпляров приложения. |
| Серверная сущность | [Репозиторий и Pinia Colada](../api-colada-expert/SKILL.md). Не зеркаль весь кэш в локальный стор. |
| Внешняя подписка, таймер или сетевой эффект | Проверь доступные VueUse и локальные composables. В `watch` укажи минимальный источник, зарегистрируй очистку до первого `await`. Освободи подписку через `onScopeDispose` или `onUnmounted` по владельцу. |

При смене параметра один и тот же экземпляр страницы может оставаться смонтированным. Отмени старую работу, проверь актуальность операции перед публикацией результата, ошибки и сбросом loading в `finally`. Для `KeepAlive` отдельно проверь деактивацию. Для повторного запуска определи политику явно, например один сохранённый запрос или только последнее выделение текста.

## Как убедиться

Проверь изменение props без remount, повторный клик, уход до ответа и поздний ответ предыдущей операции. Для подписки проверь повторное открытие и единственное срабатывание. Отдельно проверь клавиатуру и видимый фокус в браузере. Команды см. в [тестировании](../insight-book-testing/SKILL.md).
