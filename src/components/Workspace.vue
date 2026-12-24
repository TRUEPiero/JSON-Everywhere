<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import Editor from './Editor.vue'
import { newDocument, openTab, saveDocument, writerId, type DocumentData } from '../documents'

defineProps<{ panel: boolean }>()
const origins = ['http://*/*', 'https://*/*']
const allowed = ref(false)
const documents = ref<DocumentData[]>([])
const activeId = ref('')
const active = computed(() => documents.value.find(doc => doc.id === activeId.value))
const editor = ref<InstanceType<typeof Editor>>()
const picker = ref<HTMLInputElement>()
const error = ref('')
const ready = ref(false)

function report(reason: unknown) {
  error.value = reason instanceof Error ? reason.message : String(reason)
}

function persist(doc: DocumentData) {
  void saveDocument(doc).catch(report)
}

function add(doc: DocumentData) {
  documents.value.push(doc)
  activeId.value = doc.id
  persist(doc)
}

function change(doc: DocumentData, text: string) {
  doc.text = text
  persist(doc)
}

async function close(doc: DocumentData) {
  if (doc.text && !confirm('Закрыть документ и удалить локальную копию?')) return
  try {
    await chrome.storage.local.remove('doc:' + doc.id)
  } catch (reason) {
    report(reason)
  }
}

function sync(changes: Record<string, chrome.storage.StorageChange>, area: string) {
  if (area !== 'local') return
  for (const [key, change] of Object.entries(changes)) {
    if (!key.startsWith('doc:')) continue
    const index = documents.value.findIndex(doc => doc.id === key.slice(4))
    const doc = change.newValue as (DocumentData & { writerId: string }) | undefined
    // Уведомление о собственной записи может прийти уже после следующего ввода.
    if (doc?.writerId === writerId) continue
    if (!doc) {
      if (index >= 0) documents.value.splice(index, 1)
    } else if (index < 0) documents.value.push(doc)
    else documents.value[index] = doc
  }
  if (!active.value) activeId.value = documents.value[0]?.id ?? ''
}

onMounted(async () => {
  try {
    allowed.value = await chrome.permissions.contains({ origins })
    const stored = await chrome.storage.local.get(null)
    documents.value = Object.keys(stored).filter(key => key.startsWith('doc:'))
      .map(key => stored[key] as DocumentData)
    activeId.value = location.hash.slice(1)
    if (!active.value) activeId.value = documents.value[0]?.id ?? ''
    chrome.storage.onChanged.addListener(sync)
    if (!documents.value.length) add(newDocument())
  } catch (reason) {
    report(reason)
  }
  ready.value = true
})

async function access() {
  try {
    if (allowed.value) await chrome.permissions.remove({ origins })
    else await chrome.permissions.request({ origins })
    allowed.value = await chrome.permissions.contains({ origins })
  } catch (reason) {
    report(reason)
  }
}

async function paste() {
  try {
    const text = await navigator.clipboard.readText()
    if (active.value && !active.value.text) editor.value?.replaceAll(text)
    else add(newDocument(text, 'Буфер обмена'))
  } catch {
    error.value = 'Не удалось прочитать буфер. Вставьте текст через Ctrl+V.'
  }
}

async function importFiles(files: FileList | null) {
  try {
    for (const file of Array.from(files ?? [])) add(newDocument(await file.text(), file.name))
  } catch (reason) {
    report(reason)
  }
  if (picker.value) picker.value.value = ''
}

function download(doc: DocumentData) {
  const link = document.createElement('a')
  link.download = doc.name.replace(/\.json$/i, '') + '.json'
  link.href = URL.createObjectURL(new Blob([doc.text], { type: 'application/json' }))
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}

function closePanel() {
  parent.postMessage('json-panel-close', '*')
}
</script>

<template>
  <main @dragover.prevent @drop.prevent="importFiles($event.dataTransfer?.files ?? null)">
    <header class="bar">
      <strong>JSON Everywhere</strong>
      <button v-if="panel" class="primary" @click="openTab(activeId)">Во вкладке</button>
      <button v-if="panel" class="close-panel" aria-label="Закрыть панель" title="Закрыть панель" @click="closePanel">×</button>
      <div v-if="panel" class="line-break"></div>
      <button @click="add(newDocument())">+ Создать</button>
      <input hidden ref="picker" type="file" accept=".json,application/json" multiple
        @change="importFiles(picker?.files ?? null)">
      <button @click="picker?.click()">Импорт</button>
      <button v-if="active" @click="download(active)">Экспорт</button>
      <button @click="paste">Вставить из буфера</button>
      <button :class="{ active: allowed }" title="Автооткрытие JSON на HTTP и HTTPS. После изменения обновите страницу сайта."
        @click="access">Автопросмотр {{ allowed ? 'вкл.' : 'выкл.' }}</button>
    </header>
    <div v-if="error" class="bar error" role="alert">{{ error }} <button @click="error = ''">×</button></div>
    <nav>
      <div v-for="doc in documents" :key="doc.id" :class="{ active: doc.id === activeId }">
        <button @click="activeId = doc.id">{{ doc.name }}</button>
        <button title="Удалить локальную копию" @click="close(doc)">×</button>
      </div>
    </nav>
    <Editor v-if="active" :key="active.id" ref="editor" :text="active.text" @change="change(active, $event)" />
    <button v-else-if="ready" class="empty" @click="add(newDocument())">Создать документ или перетащить файл</button>
  </main>
</template>
