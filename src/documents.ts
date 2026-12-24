export interface DocumentData {
  id: string
  name: string
  text: string
}

export function newDocument(text = '', name = 'Без имени'): DocumentData {
  return { id: crypto.randomUUID(), name, text }
}

// Отдельный ключ для каждого документа, чтобы вкладки не перезаписывали соседние файлы.
export const writerId = crypto.randomUUID()

export function saveDocument(doc: DocumentData) {
  return chrome.storage.local.set({ ['doc:' + doc.id]: { ...doc, writerId } })
}

export function openTab(id?: string) {
  const url = chrome.runtime.getURL('dashboard.html') + (id ? '#' + id : '')
  return chrome.tabs.create({ url })
}

