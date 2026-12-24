import { openTab } from './documents'

export async function showPanel(tabId: number, documentId = '') {
  // Одноразовый ключ не позволяет произвольному iframe открыть сохранённые документы.
  const key = 'panel:' + crypto.randomUUID()
  await chrome.storage.session.set({ [key]: true })
  try {
    const url = chrome.runtime.getURL('dashboard.html?panel=' + key + '#' + documentId)
    const [frame] = await chrome.scripting.executeScript({
      target: { tabId },
      func: togglePanel,
      args: [url, Boolean(documentId)],
    })
    if (frame?.result) return
  } catch {
    // Внедрение недоступно на служебных страницах браузера.
  } finally {
    await chrome.storage.session.remove(key)
  }
  await openTab(documentId)
}

// Браузер переносит эту функцию в изолированный контекст активной вкладки.
// Все необходимые данные передаются аргументами.
async function togglePanel(url: string, replace: boolean) {
  const context = globalThis as typeof globalThis & { closeJsonPanel?: () => void }
  if (context.closeJsonPanel) {
    context.closeJsonPanel()
    if (!replace) return true
  }

  const host = document.createElement('json-everywhere-panel')
  const root = host.attachShadow({ mode: 'closed' })
  const frame = document.createElement('iframe')
  frame.title = 'JSON Everywhere'
  frame.allow = 'clipboard-read; clipboard-write'
  frame.src = url
  frame.style.cssText = 'position:fixed;inset:0 0 0 auto;width:min(480px,100vw);height:100%;border:0;background:white;z-index:2147483647;box-shadow:-4px 0 20px #14253a29'
  root.append(frame)

  return new Promise<boolean>(resolve => {
    const timer = setTimeout(() => {
      resolve(false)
      close()
    }, 5000)

    function close() {
      clearTimeout(timer)
      window.removeEventListener('message', receive)
      host.remove()
      delete context.closeJsonPanel
      resolve(true)
    }

    function receive(event: MessageEvent) {
      if (event.source !== frame.contentWindow || event.origin !== new URL(url).origin) return
      if (event.data === 'json-panel-close') close()
      if (event.data === 'json-panel-ready') {
        clearTimeout(timer)
        resolve(true)
      }
    }

    context.closeJsonPanel = close
    window.addEventListener('message', receive)
    document.documentElement.append(host)
  })
}
