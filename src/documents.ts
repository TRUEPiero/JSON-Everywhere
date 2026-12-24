export interface DocumentData {
  id: string
  name: string
  text: string
  revision: string
  writer?: string
  temporary: boolean
}

export const defaults = { privateMode: false, remember: true, mask: false }
export type Preferences = typeof defaults
export const writerId = crypto.randomUUID()

export async function preferences(): Promise<Preferences> {
  const { settings } = await chrome.storage.local.get('settings')
  return { ...defaults, ...settings }
}

export function newDocument(text = '', name = 'Без имени', temporary = false): DocumentData {
  return { id: crypto.randomUUID(), name, text, revision: '', temporary }
}

export function area(doc: DocumentData) {
  return doc.temporary ? chrome.storage.session : chrome.storage.local
}

export function openTab(id?: string) {
  const url = chrome.runtime.getURL('dashboard.html') + (id ? '#' + id : '')
  return chrome.tabs.create({ url })
}

export function resolveWrite(doc: DocumentData, stored?: DocumentData): DocumentData {
  // При расхождении версий обе правки должны остаться доступными.
  if ((stored?.revision ?? '') !== doc.revision && stored?.writer !== doc.writer) {
    return { ...doc, id: crypto.randomUUID(), name: doc.name + ' · конфликт', revision: crypto.randomUUID() }
  }
  return { ...doc, revision: crypto.randomUUID() }
}

export async function saveDocument(doc: DocumentData) {
  const storage = area(doc)
  const key = 'doc:' + doc.id
  const stored = (await storage.get(key))[key] as DocumentData | undefined
  const saved = resolveWrite(doc, stored)
  await storage.set({ ['doc:' + saved.id]: saved })
  return saved
}

export async function createFromSite(text: string, name: string) {
  const settings = await preferences()
  const doc = newDocument(text, name, settings.privateMode || !settings.remember)
  try {
    return await saveDocument(doc)
  } catch (error) {
    if (doc.temporary) throw error
    return saveDocument({ ...doc, temporary: true, name: name + ' · ошибка сохранения, экспортируйте' })
  }
}
