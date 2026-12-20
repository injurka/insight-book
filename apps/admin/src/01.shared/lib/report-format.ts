export function bytes(value: number | null) {
  if (value === null)
    return 'Нет данных'

  if (value < 1024)
    return `${value} Б`

  const scale = Math.min(4, Math.floor(Math.log(value) / Math.log(1024)))

  return `${(value / 1024 ** scale).toLocaleString('ru-RU', { maximumFractionDigits: 2 })} ${['Б', 'КиБ', 'МиБ', 'ГиБ', 'ТиБ'][scale]}`
}
