import { createApp } from 'vue'
import Workspace from '../../src/components/Workspace.vue'
import '../../src/styles/main.css'

async function start() {
  const panel = window !== window.top
  if (panel) {
    const key = new URLSearchParams(location.search).get('panel')
    if (!key?.startsWith('panel:')) return
    const session = await chrome.storage.session.get(key)
    if (session[key] !== true) return
    await chrome.storage.session.remove(key)
  }

  createApp(Workspace, { panel }).mount('#app')
  if (panel) parent.postMessage('json-panel-ready', '*')
}

void start()
