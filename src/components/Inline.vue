<script setup lang="ts">
import { ref } from 'vue'
import Editor from './Editor.vue'

const props = defineProps<{ original: string; editable: boolean; port: MessagePort }>()
const text = ref(props.original)
const editor = ref<InstanceType<typeof Editor>>()
const compact = ref(true)

function apply() {
  const value = editor.value?.formatted(compact.value)
  if (value == null) return alert('Сначала исправьте JSON.')
  props.port.postMessage({ type: 'apply', text: value })
}

function transfer() {
  void chrome.runtime.sendMessage({ type: 'workspace', text: text.value })
}
</script>

<template>
  <main>
    <header class="bar">
      <strong>JSON Everywhere</strong>
      <button @click="transfer">Сохранить копию в редакторе</button>
      <template v-if="editable">
        <select v-model="compact">
          <option :value="true">Компактно</option>
          <option :value="false">С отступами</option>
        </select>
        <button class="primary" @click="apply">Применить</button>
      </template>
      <button @click="port.postMessage({ type: 'close' })">{{ editable ? 'Отмена' : 'Показать оригинал' }}</button>
    </header>
    <Editor ref="editor" :text="text" @change="text = $event" />
  </main>
</template>
