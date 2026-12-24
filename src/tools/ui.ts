export const tools = ['Сравнение', 'Генератор', 'Проверка', 'Конвертер'] as const
export type Tool = (typeof tools)[number]
export function download(data: string | Blob, name: string) {
  const link = document.createElement('a')
  link.download = name
  link.href = URL.createObjectURL(
    typeof data === 'string' ? new Blob([data], { type: 'text/plain;charset=utf-8' }) : data,
  )
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}
