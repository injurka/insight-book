let topic = ''

export function setPendingTopic(next: string) {
  topic = next
}

export function takePendingTopic() {
  const value = topic
  topic = ''

  return value
}
