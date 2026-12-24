<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import Editor from './Editor.vue'
import { defaults, newDocument, openTab, preferences, writerId, type DocumentData } from '../documents'

defineProps<{ panel: boolean }>()
const settings = ref({ ...defaults })
const settingsBox = ref<HTMLDialogElement>()
const trash = ref<DocumentData>()
const documents = ref<DocumentData[]>([])
const closed = ref(new Set<string>())
const temporary = computed(() => settings.value.privateMode || !settings.value.remember)
const visible = computed(() => documents.value.filter((doc) => doc.temporary || !temporary.value))
const opened = computed(() => visible.value.filter((doc) => !closed.value.has(doc.id)))
const activeId = ref('')
const active = computed(() => opened.value.find((doc) => doc.id === activeId.value))
const picker = ref<HTMLInputElement>()
const error = ref('')
const pending = ref(new Map<string, number>())
const failed = ref(new Set<string>())
const origins = ref<string[]>([])
const site = ref(location.ancestorOrigins?.[0] || '')
const globalAccess = ['http://*/*', 'https://*/*']

function report(reason: unknown) {
  error.value = String(reason)
}

async function access(add: boolean, all = false, pattern = '') {
  try {
    let targets = globalAccess
    if (pattern) targets = [pattern]
    else if (!all) {
      const url = new URL(site.value)
      if (!['https:', 'http:'].includes(url.protocol)) throw new Error('Нужен адрес HTTP или HTTPS')
      targets = [url.protocol + '//' + url.hostname + '/*']
    }
    const granted = add
      ? await chrome.permissions.request({ origins: targets })
      : await chrome.permissions.remove({ origins: all ? origins.value : targets })
    if (!granted) report('Доступ не изменён. Проверьте разрешения расширения в браузере.')
    else error.value = ''
    await refreshSites()
  } catch (reason) {
    report(reason)
  }
}

async function refreshSites() {
  origins.value = (await chrome.permissions.getAll()).origins ?? []
}

async function configure() {
  try {
    await chrome.storage.local.set({ settings: { ...settings.value } })
  } catch (reason) {
    settings.value = await preferences()
    report(reason)
  }
}

function select(id: string) {
  closed.value.delete(id)
  activeId.value = id
}

function restore(id: string) {
  select(id)
  settingsBox.value?.close()
}

function close(id: string) {
  if (failed.value.has(id))
    return report('Сначала экспортируйте несохранённый документ или повторите сохранение.')
  closed.value.add(id)
  if (activeId.value === id) activeId.value = opened.value[0]?.id ?? ''
}

async function remove(doc: DocumentData) {
  try {
    const response = await chrome.runtime.sendMessage({ type: 'remove', doc: { ...doc, writer: writerId } })
    if (response.error) throw new Error(response.error)
    documents.value = documents.value.filter((item) => item.id !== doc.id)
    if (!active.value) activeId.value = opened.value[0]?.id ?? ''
    trash.value = undefined
  } catch (reason) {
    report(reason)
  }
}

async function persist(doc: DocumentData) {
  const id = doc.id
  const serial = (pending.value.get(id) ?? 0) + 1
  pending.value.set(id, serial)
  try {
    const reply = await chrome.runtime.sendMessage({ type: 'save', doc: { ...doc, writer: writerId } })
    if (reply.error) throw new Error(reply.error)
    const saved: DocumentData = reply.saved
    doc.revision = saved.revision
    if (saved.id !== id && pending.value.get(id) === serial) {
      report('Документ изменён в другом окне. Ваша версия сохранена отдельной копией.')
      const stored = doc.temporary ? chrome.storage.session : chrome.storage.local
      const key = 'doc:' + id
      const remote = (await stored.get(key))[key] as DocumentData | undefined
      if (pending.value.get(id) !== serial) return
      documents.value = documents.value.filter((item) => item.id !== id && item.id !== saved.id)
      if (remote) documents.value.push(remote)
      documents.value.push(saved)
      select(saved.id)
    }
    failed.value.delete(id)
  } catch (reason) {
    failed.value.add(id)
    closed.value.delete(id)
    report('Не удалось сохранить. Экспортируйте документ. ' + String(reason))
  } finally {
    if (pending.value.get(id) === serial) pending.value.delete(id)
  }
}

function add(doc: DocumentData) {
  doc.temporary = temporary.value
  documents.value.push(doc)
  select(doc.id)
  void persist(doc)
}

function change(doc: DocumentData, text: string) {
  doc.text = text
  void persist(doc)
}

function sync(changes: Record<string, chrome.storage.StorageChange>, area: string) {
  if (!['local', 'session'].includes(area)) return
  if (changes.settings) {
    settings.value = { ...defaults, ...changes.settings.newValue }
    if (!active.value) activeId.value = opened.value[0]?.id ?? ''
    if (!opened.value.length && temporary.value && document.hasFocus()) add(newDocument())
  }
  for (const [key, change] of Object.entries(changes)) {
    if (!key.startsWith('doc:')) continue
    const id = key.slice(4)
    const doc = change.newValue as DocumentData | undefined
    if (doc?.writer === writerId || pending.value.has(id) || failed.value.has(id)) continue
    const index = documents.value.findIndex((item) => item.id === id)
    if (!doc) {
      if (index >= 0) documents.value.splice(index, 1)
    } else if (index < 0) documents.value.push(doc)
    else documents.value[index] = doc
  }
  if (!active.value) activeId.value = opened.value[0]?.id ?? ''
}

onMounted(async () => {
  try {
    settings.value = await preferences()
    await refreshSites()
    for (const storage of [chrome.storage.local, chrome.storage.session]) {
      const stored = await storage.get(null)
      for (const [key, data] of Object.entries(stored)) {
        if (key.startsWith('doc:'))
          documents.value.push({ revision: '', temporary: storage === chrome.storage.session, ...data })
      }
    }
    activeId.value = location.hash.slice(1)
    if (!active.value) activeId.value = opened.value[0]?.id ?? ''
    chrome.storage.onChanged.addListener(sync)
    chrome.permissions.onAdded.addListener(refreshSites)
    chrome.permissions.onRemoved.addListener(refreshSites)
    if (!active.value) add(newDocument())
  } catch (reason) {
    report(reason)
  }
})

async function paste() {
  try {
    const text = await navigator.clipboard.readText()
    add(newDocument(text, 'Буфер обмена'))
  } catch {
    report('Вставьте текст через Ctrl+V.')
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
      <button @click="settingsBox?.showModal()">Настройки</button>
      <button v-if="panel" class="primary" @click="openTab(activeId)">Во вкладке</button>
      <button v-if="panel" class="close-panel" aria-label="Закрыть панель" @click="closePanel">×</button>
      <div v-if="panel" class="line-break"></div>
      <button @click="add(newDocument())">+ Создать</button>
      <input
        hidden
        ref="picker"
        type="file"
        accept=".json,application/json"
        multiple
        @change="importFiles(picker?.files ?? null)"
      />
      <button @click="picker?.click()">Импорт</button>
      <button v-if="active" @click="download(active)">Экспорт</button>
      <button @click="paste">Вставить из буфера</button>
      <small v-if="active">{{
        failed.has(activeId)
          ? 'Ошибка записи'
          : pending.has(activeId)
            ? 'Сохранение…'
            : active.temporary
              ? 'До выхода из браузера'
              : 'Сохранено'
      }}</small>
      <button v-if="active && failed.has(activeId)" @click="persist(active)">Повторить</button>
    </header>
    <div v-if="error" class="bar error" role="alert">{{ error }} <button @click="error = ''">×</button></div>
    <nav>
      <div v-for="doc in opened" :key="doc.id" :class="{ active: doc.id === activeId }">
        <button @click="select(doc.id)">{{ doc.temporary ? '◷ ' : '' }}{{ doc.name }}</button>
        <button title="Закрыть без удаления" @click="close(doc.id)">×</button>
      </div>
    </nav>
    <KeepAlive>
      <Editor
        v-if="active"
        :key="active.id"
        :text="active.text"
        :documents="opened"
        :document-id="active.id"
        :temporary="temporary || active.temporary"
        @new-document="add(newDocument($event, 'Результат'))"
        :mask="settings.mask"
        @change="change(active, $event)"
        @save="download(active)"
      />
    </KeepAlive>
    <button v-if="!active" class="empty" @click="add(newDocument())">Создать документ</button>
    <dialog ref="settingsBox" @close="trash = undefined">
      <div class="bar">
        <strong>Настройки</strong><button class="close-panel" @click="settingsBox?.close()">×</button>
      </div>
      <label
        ><input type="checkbox" v-model="settings.privateMode" @change="configure" /> Приватный режим</label
      >
      <label
        ><input type="checkbox" v-model="settings.remember" @change="configure" /> Хранить документы после
        перезапуска</label
      >
      <label
        ><input type="checkbox" v-model="settings.mask" @change="configure" /> Маскировать чувствительные поля
        при копировании кнопками</label
      >
      <p>
        Временные документы доступны до завершения сеанса. Постоянные скрыты, пока включён приватный режим или
        отключено хранение. Закрытые вкладки можно открыть ниже.
      </p>
      <h3>Автопросмотр и кнопка JSON на сайте</h3>
      <div class="bar">
        <input v-model="site" placeholder="https://example.com" />
        <button @click="access(true)">Разрешить сайт</button>
        <button @click="access(true, true)">Все сайты</button>
        <button v-if="origins.length" @click="access(false, true)">Отозвать все</button>
      </div>
      <div v-for="origin in origins" :key="origin">
        {{ origin }} <button @click="access(false, false, origin)">Отозвать</button>
      </div>
      <p>После изменения доступа обновите страницу сайта.</p>
      <p v-if="error" class="error">{{ error }}</p>
      <h3>Документы</h3>
      <div v-for="doc in visible" :key="doc.id" class="bar">
        <button
          @click="restore(doc.id)"
        >
          {{ doc.name }}
        </button>
        <small>{{ doc.temporary ? 'Временный' : 'Локальный' }}</small>
        <button v-if="trash !== doc" @click="trash = doc">Удалить</button>
        <button v-else class="error" @click="remove(doc)">Удалить во всех окнах?</button>
      </div>
    </dialog>
  </main>
</template>
