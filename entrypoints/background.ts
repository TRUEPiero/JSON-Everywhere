import { defineBackground } from 'wxt/utils/define-background'
import { newDocument, openTab, saveDocument } from '../src/documents'
import { showPanel } from '../src/panel'

const matches = ['http://*/*', 'https://*/*']
const pageScript = { id: 'json-pages', matches, js: ['page.js'], runAt: 'document_start' as const }

async function updateAccess() {
  const allowed = await chrome.permissions.contains({ origins: matches })
  const [registered] = await chrome.scripting.getRegisteredContentScripts({ ids: [pageScript.id] })
  if (!allowed) {
    if (registered) await chrome.scripting.unregisterContentScripts({ ids: [pageScript.id] })
  } else if (registered) {
    // После обновления расширения регистрация может указывать на прежний content.js.
    await chrome.scripting.updateContentScripts([pageScript])
  } else {
    await chrome.scripting.registerContentScripts([pageScript])
  }
}

function createMenus() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({
      id: 'selection', title: 'Открыть выделение в JSON Everywhere', contexts: ['selection'],
    })
    chrome.contextMenus.create({
      id: 'edit', title: 'Редактировать textarea как JSON', contexts: ['editable'],
      documentUrlPatterns: matches,
    })
  })
}

export default defineBackground(() => {
  chrome.action.onClicked.addListener(tab => {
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
      const doc = newDocument(info.selectionText, 'Выделение')
      await saveDocument(doc)
      await showPanel(tab.id, doc.id)
      return
    }

    const frameId = info.frameId ?? 0
    try {
      await chrome.tabs.sendMessage(tab.id, 'edit', { frameId })
    } catch {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id, frameIds: [frameId] }, files: pageScript.js,
      })
      await chrome.tabs.sendMessage(tab.id, 'edit', { frameId })
    }
  })

  chrome.runtime.onMessage.addListener((message, sender) => {
    if (sender.url?.startsWith(chrome.runtime.getURL('inline.html')) &&
        message.type === 'workspace' && typeof message.text === 'string') {
      const doc = newDocument(message.text, 'Копия JSON')
      void saveDocument(doc).then(() => openTab(doc.id))
    }
  })
})
