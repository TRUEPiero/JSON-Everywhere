<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref, watch } from 'vue'
import { basicSetup, EditorView } from 'codemirror'
import { EditorState, Transaction } from '@codemirror/state'
import { json } from '@codemirror/lang-json'
import { indentUnit } from '@codemirror/language'
import { undo, redo, isolateHistory } from '@codemirror/commands'
import { openSearchPanel } from '@codemirror/search'
import type { Node } from 'jsonc-parser'
import TreeNode from './TreeNode.vue'
import { analyze, atCursor, paths, raw, removeRange, render } from '../json'

const props = defineProps<{ text: string }>()
const emit = defineEmits<{ change: [text: string] }>()
const host = ref<HTMLElement>()
let view: EditorView
const cursor = ref(0)
const tree = ref(window.innerWidth >= 740)
const status = ref('')
const result = computed(() => analyze(props.text))
const selected = computed(() => result.value.root && atCursor(result.value.root, cursor.value))
const location = computed(() => selected.value && paths(selected.value))

onMounted(() => {
  view = new EditorView({
    parent: host.value,
    doc: props.text,
    extensions: [
      basicSetup, json(), indentUnit.of('  '), EditorView.lineWrapping,
      EditorState.phrases.of({
        Find: 'Найти', Replace: 'Заменить', next: 'Далее', previous: 'Назад',
        all: 'Все', replace: 'Заменить', 'replace all': 'Заменить все',
        'match case': 'Регистр', regexp: 'Регулярное выражение',
        'by word': 'Слово целиком', close: 'Закрыть',
      }),
      EditorView.updateListener.of(update => {
        cursor.value = update.state.selection.main.head
        if (update.docChanged) emit('change', update.state.doc.toString())
      }),
    ],
  })
})
onBeforeUnmount(() => view.destroy())

// Изменения из другого окна не должны записываться обратно бесконечно.
watch(() => props.text, text => {
  if (view.state.doc.toString() !== text) {
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: text },
      annotations: Transaction.addToHistory.of(false),
    })
  }
})

function select(node: Node) {
  view.dispatch({
    selection: { anchor: node.offset + node.length, head: node.offset },
    scrollIntoView: true,
  })
}

function replace(from: number, to: number, insert: string) {
  view.dispatch({
    changes: { from, to, insert }, selection: { anchor: from },
    annotations: isolateHistory.of('full'), scrollIntoView: true,
  })
}

function formatted(compact: boolean) {
  return result.value.root ? render(props.text, result.value.root, compact) : null
}

function format(compact: boolean) {
  const text = formatted(compact)
  if (text !== null) replace(0, view.state.doc.length, text)
}

function edit(node: Node, rename = false) {
  const value = prompt(rename ? 'Новое имя ключа' : 'Значение в формате JSON', rename ? node.value : raw(props.text, node))
  if (value === null) return
  const insert = rename ? JSON.stringify(value) : value
  const error = analyze(insert).error
  if (error) return alert(error)
  replace(node.offset, node.offset + node.length, insert)
}

function add(node: Node) {
  const key = node.type === 'object' ? prompt('Имя нового свойства') : ''
  if (key === null) return
  const value = prompt('Значение в формате JSON', 'null')
  if (value === null) return
  const error = analyze(value).error
  if (error) return alert(error)
  const prefix = node.type === 'object' ? JSON.stringify(key) + ': ' : ''
  const end = node.offset + node.length - 1
  replace(end, end, (node.children?.length ? ', ' : '') + prefix + value)
}

function remove(node: Node) {
  const { from, to } = removeRange(node)
  replace(from, to, '')
}

function decode(node: Node) {
  const text: string = node.value
  const error = analyze(text).error
  if (error) return alert('Внутри строки нет корректного JSON. ' + error)
  replace(node.offset, node.offset + node.length, text)
}

async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    status.value = 'Скопировано'
  } catch {
    status.value = 'Нет доступа к буферу'
  }
  setTimeout(() => { status.value = '' }, 2000)
}

defineExpose({ formatted, replaceAll: (text: string) => replace(0, view.state.doc.length, text) })
</script>

<template>
  <section class="editor">
    <div class="bar">
      <button :class="{ active: tree }" @click="tree = !tree">Дерево</button>
      <button :disabled="!result.root" @click="format(false)">Форматировать</button>
      <button :disabled="!result.root" @click="format(true)">Сжать</button>
      <button title="Отменить" @click="undo(view)">↶</button>
      <button title="Повторить" @click="redo(view)">↷</button>
      <button @click="openSearchPanel(view)">Найти / заменить</button>
      <button @click="copy(text)">Копировать всё</button>
      <button v-if="selected?.type === 'string'" @click="decode(selected)">Раскрыть JSON</button>
    </div>
    <div class="panes">
      <aside v-if="tree && result.root && selected">
        <div class="bar">
          <button @click="edit(selected)">Изменить</button>
          <button v-if="selected.parent?.type === 'property'"
            @click="edit(selected.parent.children![0], true)">Переименовать</button>
          <button v-if="['array', 'object'].includes(selected.type)" @click="add(selected)">Добавить</button>
          <button v-if="selected.parent" @click="remove(selected)">Удалить</button>
        </div>
        <div class="tree">
          <TreeNode :node="result.root" :selected="selected" :text="text" label="$" :select="select" />
        </div>
      </aside>
      <div ref="host" class="code"></div>
    </div>
    <footer class="bar">
      <span :class="{ error: result.error || result.warning }">
        {{ status || result.error || result.warning || '✓ JSON корректен' }}
      </span>
      <template v-if="selected && location">
        <button @click="copy(raw(text, selected))">Значение</button>
        <button title="Копировать JSONPath" class="path" @click="copy(location.path)">{{ location.path }}</button>
        <button :title="location.pointer" @click="copy(location.pointer)">JSON Pointer</button>
      </template>
    </footer>
  </section>
</template>
