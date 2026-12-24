import { defineBackground } from 'wxt/utils/define-background'
import { area, createFromSite, openTab, saveDocument, type DocumentData } from '../src/documents'
import { showPanel } from '../src/panel'

const matches = ['http://*/*', 'https://*/*']
const pageScript = { id: 'json-pages', js: ['page.js'], runAt: 'document_start' as const }

async function updateAccess() {
  const { origins = [] } = await chrome.permissions.getAll()
  const sites = origins.filter((origin) => /^https?:/.test(origin))
  const [registered] = await chrome.scripting.getRegisteredContentScripts({ ids: [pageScript.id] })
  if (!sites.length) {
    if (registered) await chrome.scripting.unregisterContentScripts({ ids: [pageScript.id] })
    return
  }
  const script = { ...pageScript, matches: sites }
  if (registered) await chrome.scripting.updateContentScripts([script])
  else await chrome.scripting.registerContentScripts([script])
}

function createMenus() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: 'selection',
      title: 'Открыть выделение в JSON Everywhere',
      contexts: ['selection'],
    })
    chrome.contextMenus.create({
      id: 'edit',
      title: 'Редактировать textarea как JSON',
      contexts: ['editable'],
      documentUrlPatterns: matches,
    })
  })
}

// Редактор передаёт последнюю правку сразу. Очередь переживает закрытие iframe.
// Объединяем только соседние записи одного документа из одного окна.
type Reply = (response: unknown) => void
interface Job {
  doc: DocumentData
  originalId: string
  remove: boolean
  replies: Reply[]
}
const jobs: Job[] = []
let busy = false

async function drain() {
  if (busy) return
  busy = true
  while (jobs.length) {
    const { doc, originalId, remove, replies } = jobs.shift()!
    try {
      const saved = remove ? await area(doc).remove('doc:' + doc.id) : await saveDocument(doc)
      if (saved && saved.id !== doc.id) {
        for (const job of jobs) {
          if (job.doc.id === doc.id && job.doc.writer === doc.writer) job.doc.id = saved.id
        }
      }
      // Текст уже есть в окне. Не отправляем большие документы обратно на каждую клавишу.
      for (const reply of replies) {
        if (saved && saved.id === originalId) reply({ saved: { id: saved.id, revision: saved.revision } })
        else reply({ saved })
      }
    } catch (error) {
      for (const reply of replies) reply({ error: String(error) })
    }
  }
  busy = false
}

function enqueue(doc: DocumentData, remove: boolean, reply: Reply) {
  const last = jobs.at(-1)
  if (last && !last.remove && !remove && last.doc.id === doc.id && last.doc.writer === doc.writer) {
    last.doc = doc
    last.replies.push(reply)
    return
  }
  jobs.push({ doc, originalId: doc.id, remove, replies: [reply] })
  setTimeout(drain, remove ? 0 : 160)
}

export default defineBackground(() => {
  chrome.action.onClicked.addListener((tab) => {
    if (tab.id != null) void showPanel(tab.id)
  })
  chrome.permissions.onAdded.addListener(updateAccess)
  chrome.permissions.onRemoved.addListener(updateAccess)
  chrome.runtime.onInstalled.addListener(() => {
    createMenus()
    void updateAccess()
  })

  chrome.contextMenus.onClicked.addListener(async (info, tab) => {
    if (tab?.id == null) return
    if (info.menuItemId === 'selection') {
      try {
        const doc = await createFromSite(info.selectionText ?? '', 'Выделение')
        await showPanel(tab.id, doc.id)
      } catch {
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          func: () => alert('Нет места для выделения. Скопируйте текст и освободите место в редакторе.'),
        })
      }
      return
    }

    const frameId = info.frameId ?? 0
    try {
      await chrome.tabs.sendMessage(tab.id, 'edit', { frameId })
    } catch {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id, frameIds: [frameId] },
        files: pageScript.js,
      })
      await chrome.tabs.sendMessage(tab.id, 'edit', { frameId })
    }
  })

  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    const url = sender.url?.split(/[?#]/)[0]
    if (url === chrome.runtime.getURL('dashboard.html') && ['save', 'remove'].includes(message.type)) {
      enqueue(message.doc, message.type === 'remove', reply)
      return true
    }
    if (
      [chrome.runtime.getURL('inline.html'), chrome.runtime.getURL('dashboard.html')].includes(url ?? '') &&
      message.type === 'workspace' &&
      typeof message.text === 'string'
    ) {
      createFromSite(message.text, 'Копия JSON')
        .then((doc) => openTab(doc.id))
        .then(() => reply({ ok: true }))
        .catch((error) => reply({ error: String(error) }))
      return true
    }
  })
})
