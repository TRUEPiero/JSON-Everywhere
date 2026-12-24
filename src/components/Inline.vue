<script setup lang="ts">
import { onMounted, ref } from 'vue'
import Editor from './Editor.vue'
import { analyze, render } from '../json'
import { preferences } from '../documents'

const props = defineProps<{ original: string; editable: boolean; port: MessagePort }>()
const source = analyze(props.original)
const text = ref(!props.editable && source.root ? render(props.original, source.root) : props.original)
const style = ref('original')
const error = ref('')
const mask = ref(true)
onMounted(async () => {
  chrome.storage.onChanged.addListener((changes) => {
    if (changes.settings) mask.value = !!changes.settings.newValue?.mask
  })
  mask.value = (await preferences()).mask
})

function apply() {
  const root = analyze(text.value).root
  if (!root) {
    error.value = 'Сначала исправьте JSON.'
    return
  }
  let value = render(text.value, root, style.value !== 'pretty')
  if (style.value === 'escaped') value = JSON.stringify(value)
  if (style.value === 'original') {
    const indent = props.original.match(/\n([ \t]+)/)?.[1]
    if (text.value === props.original) value = props.original
    else if (indent) value = render(text.value, root, false, 0, false, indent)
    else if (/[:,] /.test(props.original)) {
      value = value.replace(/"(?:\\.|[^"\\])*"|[:,]/g, (token) =>
        token.length > 1 || !props.original.includes(token + ' ') ? token : token + ' ',
      )
    }
  }
  props.port.postMessage({ type: 'apply', text: value })
}

async function transfer() {
  const response = await chrome.runtime.sendMessage({ type: 'workspace', text: text.value })
  error.value = response.error || ''
}

function download() {
  const link = document.createElement('a')
  link.download = 'document.json'
  link.href = URL.createObjectURL(new Blob([text.value], { type: 'application/json' }))
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}
</script>

<template>
  <main>
    <header class="bar">
      <strong>JSON Everywhere</strong>
      <button @click="transfer">Сохранить копию в редакторе</button>
      <template v-if="editable">
        <select v-model="style">
          <option value="original">Исходный стиль</option>
          <option value="compact">Компактно</option>
          <option value="pretty">С отступами</option>
          <option value="escaped">Экранированная строка</option>
        </select>
        <button class="primary" @click="apply">Применить</button>
      </template>
      <button @click="port.postMessage({ type: 'close' })">
        {{ editable ? 'Отмена' : 'Показать оригинал' }}
      </button>
      <span class="error">{{ error }}</span>
    </header>
    <Editor :text="text" :mask="mask" @change="text = $event" @save="download" />
  </main>
</template>
