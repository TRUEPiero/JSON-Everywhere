<script setup lang="ts">
import { computed, defineAsyncComponent, onMounted, onBeforeUnmount, onActivated, onDeactivated, ref, watch, nextTick } from 'vue'
import type { DocumentData } from '../documents'
import type { Tool } from '../tools/ui'
import { basicSetup, EditorView } from 'codemirror'
import { EditorState, Transaction } from '@codemirror/state'
import { json } from '@codemirror/lang-json'
import { indentUnit } from '@codemirror/language'
import { undo, redo, isolateHistory } from '@codemirror/commands'
import { openSearchPanel } from '@codemirror/search'
import type { Node } from 'jsonc-parser'
import ChangePreview from './ChangePreview.vue'
import { Braces, Minimize2, Undo2, Redo2, Search, ListFilter, Copy, Info, Ellipsis, Network, CodeXml, Columns2 } from 'lucide-vue-next'
import TreeNode from './TreeNode.vue'
import { analyze, atCursor, raw, removeRange, render } from '../json'
import {
  escapeText,
  expand,
  filterNodes,
  keyOf,
  masked,
  moveBefore,
  nested,
  pathFormats,
  unescapeText,
} from '../operations'

const Tools = defineAsyncComponent(() => import('./Tools.vue'))
const props = defineProps<{ text: string; mask?: boolean; documents?:DocumentData[]; documentId?:string; temporary?:boolean }>()
const emit = defineEmits<{ change: [text: string]; save: []; newDocument:[text:string] }>()
const tool = ref<{name:Tool; text:string; offset:number; format:string}>()
function openTool(name:Tool, node?:Node, format='TypeScript') {
  actions.value?.close()
  tool.value={name, text:node?raw(props.text,node):props.text,offset:node?.offset??0,format}
}
function openResult(text:string) {
  tool.value=undefined
  if (props.documents) emit('newDocument',text)
  else void chrome.runtime.sendMessage({type:'workspace',text})
}
function locate(offset:number) {
  tool.value=undefined
  mode.value='Дерево и код'
  void nextTick(()=>jump(offset))
}
watch(()=>props.text,()=>{tool.value=undefined})
const host = ref<HTMLElement>()
let view: EditorView
let scroll = 0
const cursor = ref(0)
const anchor = ref(0)
const views = [
  { name: 'Дерево', icon: Network },
  { name: 'Код', icon: CodeXml },
  { name: 'Дерево и код', icon: Columns2 },
]
const mode = ref(window.innerWidth >= 740 ? 'Дерево и код' : 'Код')
const inspect = ref(false)
const status = ref('')
const result = computed(() => analyze(props.text))
const canUnescape = computed(() => {
  const start = Math.min(anchor.value, cursor.value)
  const end = Math.max(anchor.value, cursor.value)
  const text = start === end ? props.text : props.text.slice(start, end)
  const root = start === end ? result.value.root : analyze(text).root
  return root ? root.type === 'string' : text.includes('\\')
})
const selected = computed(() => result.value.root && atCursor(result.value.root, cursor.value))
const formats = computed(() => selected.value && pathFormats(selected.value))
const problems = ref(false)
const actions = ref<HTMLDialogElement>()
const dialog = ref('')
const input = ref('')
const property = ref('')
const error = ref('')
const original = ref('')
const from = ref(0)
const to = ref(0)
const initial = ref('')
const find = ref(false)
const query = ref('')
const scope = ref('all')
const type = ref('')
const exact = ref(false)
const regex = ref(false)
const filter = ref(true)

const search = computed(() => {
  if (!find.value || !result.value.root || (!query.value && !type.value)) return { nodes: null }
  try {
    return {
      nodes: filterNodes(
        result.value.root,
        props.text,
        query.value,
        scope.value,
        type.value,
        exact.value,
        regex.value,
      ),
    }
  } catch {
    return { nodes: [], error: 'Ошибка регулярного выражения' }
  }
})
const current = computed(() => search.value.nodes?.findIndex((n) => n === selected.value) ?? -1)
watch(search, (value) => {
  if (value.nodes?.length && current.value < 0) select(value.nodes[0])
})
function step(direction: number) {
  const nodes = search.value.nodes
  if (nodes?.length) select(nodes[(current.value + direction + nodes.length) % nodes.length])
}

onMounted(() => {
  view = new EditorView({
    parent: host.value,
    doc: props.text,
    extensions: [
      basicSetup,
      json(),
      indentUnit.of('  '),
      EditorView.lineWrapping,
      EditorState.phrases.of({
        Find: 'Найти',
        Replace: 'Заменить',
        next: 'Далее',
        previous: 'Назад',
        all: 'Все',
        replace: 'Заменить',
        'replace all': 'Заменить все',
        'match case': 'Регистр',
        regexp: 'Регулярное выражение',
        'by word': 'Слово целиком',
        close: 'Закрыть',
      }),
      EditorView.updateListener.of((update) => {
        cursor.value = update.state.selection.main.head
        anchor.value = update.state.selection.main.anchor
        scroll = update.view.scrollDOM.scrollTop
        if (update.docChanged) emit('change', update.state.doc.toString())
      }),
    ],
  })
  view.scrollDOM.addEventListener('scroll', () => {
    if (view.dom.isConnected && view.dom.clientHeight) scroll = view.scrollDOM.scrollTop
  })
})
onActivated(() => {
  view.scrollDOM.scrollTop = scroll
  view.requestMeasure()
})
onDeactivated(() => {
  actions.value?.close()
  tool.value=undefined
})
onBeforeUnmount(() => view.destroy())

watch(
  () => props.text,
  (text) => {
    if (view.state.doc.toString() !== text) {
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: text },
        annotations: Transaction.addToHistory.of(false),
      })
    }
  },
)

function select(node: Node) {
  view.dispatch({ selection: { anchor: node.offset + node.length, head: node.offset }, scrollIntoView: true })
}
function replace(start: number, end: number, insert: string) {
  view.dispatch({
    changes: { from: start, to: end, insert },
    selection: { anchor: start },
    annotations: isolateHistory.of('full'),
    scrollIntoView: true,
  })
}
function format(compact: boolean, sort = false) {
  if (result.value.root)
    replace(0, props.text.length, render(props.text, result.value.root, compact, 0, sort))
}
function move(source: Node, target: Node) {
  const text = moveBefore(props.text, source, target)
  if (text !== props.text) replace(0, props.text.length, text)
  else status.value = 'Перетащите перед соседним элементом'
}

async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    status.value = 'Скопировано'
    actions.value?.close()
  } catch {
    status.value = 'Нет доступа к буферу'
  }
  setTimeout(() => {
    status.value = ''
  }, 2200)
}

function copyNode(node: Node, kind: string) {
  const token = props.mask ? masked(props.text, node) : raw(props.text, node)
  if (kind === 'key') return copy(String(keyOf(node)))
  if (kind === 'pair') return copy(JSON.stringify(keyOf(node)) + ': ' + token)
  if (kind === 'value' && node.type === 'string') return copy(JSON.parse(token))
  return copy(token)
}

function copyAll() {
  if (!props.mask) return copy(props.text)
  if (!result.value.root) return (status.value = 'Для маскирования нужен корректный JSON')
  return copyNode(result.value.root, 'json')
}

function show(name: string, value = '', start = 0, end = props.text.length) {
  dialog.value = name
  original.value = props.text
  initial.value = props.text.slice(start, end)
  from.value = start
  to.value = end
  property.value = ''
  input.value = value
  error.value = ''
  if (!actions.value?.open) actions.value?.showModal()
  void nextTick(() =>
    actions.value?.querySelector<HTMLInputElement | HTMLTextAreaElement>('input, textarea')?.focus(),
  )
}

function action(name: string, node: Node) {
  select(node)
  const value = raw(props.text, node)
  const end = node.offset + node.length
  if (name === 'value') return copyNode(node, name)
  if (name === 'menu') return show('Действия с элементом')
  if (name === 'edit') return show('Изменить значение', value, node.offset, end)
  if (name === 'add') return show('Добавить', 'null', end - 1, end - 1)
  if (name === 'rename' && node.parent?.type === 'property') {
    const key = node.parent.children![0]
    return show('Переименовать', key.value, key.offset, key.offset + key.length)
  }
  if (name === 'remove' && node.parent) {
    const range = removeRange(node)
    return show('Удалить узел?', '', range.from, range.to)
  }
  if (name === 'tab') {
    void chrome.runtime.sendMessage({ type: 'workspace', text: value }).then((reply) => {
      if (reply.error) status.value = reply.error
    })
    actions.value?.close()
    return
  }
  if (name === 'string') return show('Предпросмотр', JSON.stringify(value), node.offset, end)
  if (name === 'preview') {
    const text = nested(node)
    if (text) show('Предпросмотр', text, node.offset, end)
  }
  if (name === 'recursive') {
    try {
      show('Предпросмотр', expand(value), node.offset, end)
    } catch (reason) {
      status.value = String(reason)
    }
  }
}

async function preview(operation: string) {
  const selection = view.state.selection.main
  const whole = selection.empty || operation === 'repair'
  const start = whole ? 0 : selection.from
  const end = whole ? props.text.length : selection.to
  const before = props.text
  const text = before.slice(start, end)
  try {
    const value =
      operation === 'repair'
        ? (await import('../repair')).repair(text)
        : operation === 'escape'
          ? escapeText(text)
          : unescapeText(text)
    if (props.text !== before || !view.dom.isConnected) return
    if (value === text) {
      status.value = 'Изменений нет'
      return
    }
    show('Предпросмотр', value, start, end)
  } catch {
    show('Ошибка')
    error.value = operation === 'repair'
      ? 'Не удалось восстановить JSON автоматически. Проверьте кавычки, скобки и значения NaN или Infinity.'
      : 'Не удалось снять экранирование. Проверьте обратные косые черты или выделите строку целиком.'
  }
}

function apply() {
  if (original.value !== props.text) return (error.value = 'Текст изменился. Откройте действие повторно.')
  let insert = input.value
  if (dialog.value === 'Переименовать') insert = JSON.stringify(insert)
  if (['Добавить', 'Изменить значение'].includes(dialog.value)) {
    error.value = analyze(insert).error
    if (error.value) return
  }
  if (dialog.value === 'Добавить' && selected.value) {
    const node = selected.value
    const key = node.type === 'object' ? JSON.stringify(property.value) + ': ' : ''
    insert = (node.children?.length ? ', ' : '') + key + insert
  }
  replace(from.value, to.value, insert)
  actions.value?.close()
}

function jump(offset: number) {
  if (!result.value.root) mode.value = 'Код'
  view.dispatch({ selection: { anchor: offset }, scrollIntoView: true })
  view.focus()
}

function textSearch() {
  if (mode.value === 'Дерево') mode.value = 'Дерево и код'
  openSearchPanel(view)
}
const commands = [
  { group: 'Инструменты', title: 'Сравнить JSON', key: 'Alt+5', run: () => openTool('Сравнение') },
  { group: 'Инструменты', title: 'Создать типы и схемы', key: '', run: () => openTool('Генератор') },
  { group: 'Инструменты', title: 'Проверить по схеме', key: '', run: () => openTool('Проверка') },
  { group: 'Инструменты', title: 'Конвертер данных', key: '', run: () => openTool('Конвертер') },
  { group: 'Правка', title: 'Форматировать', key: 'Ctrl+Shift+F', run: () => format(false) },
  { group: 'Правка', title: 'Минифицировать', key: 'Ctrl+Shift+M', run: () => format(true) },
  { group: 'Правка', title: 'Сортировать ключи', key: '', run: () => format(false, true) },
  { group: 'Поиск', title: 'Поиск и замена', key: 'Ctrl+H', run: textSearch },
  { group: 'Поиск', title: 'Поиск по тексту', key: 'Ctrl+F', run: textSearch },
  {
    group: 'Поиск', title: 'Поиск по структуре',
    key: '',
    run: () => {
      find.value = true
      mode.value = 'Дерево и код'
    },
  },
  { group: 'Документ', title: 'Сохранить файл', key: 'Ctrl+S', run: () => emit('save') },
  { group: 'Документ', title: 'Копировать путь', key: 'Ctrl+Shift+C', run: () => formats.value && copy(formats.value.JSONPath) },
  { group: 'Вид', title: 'Дерево', key: 'Alt+1', run: () => (mode.value = 'Дерево') },
  { group: 'Вид', title: 'Код', key: 'Alt+2', run: () => (mode.value = 'Код') },
  { group: 'Правка', title: 'Экранировать текст', key: '', run: () => preview('escape') },
  { group: 'Правка', title: 'Снять экранирование', key: '', run: () => preview('unescape'), available: canUnescape },
  { group: 'Правка', title: 'Исправить JSON', key: '', run: () => preview('repair') },
  { group: '', title: 'Палитра команд', key: 'Ctrl+K', run: () => show('Команды') },
]

const matchingCommands = computed(() => {
  const query = input.value.trim().toLowerCase()
  return commands.filter(c => c.group && (c.available?.value ?? true) &&
    (c.title + ' ' + c.key).toLowerCase().includes(query))
})
const commandGroups = computed(() => [...new Set(matchingCommands.value.map(c => c.group))])

function moveFocus(event: KeyboardEvent, step: number) {
  const items = Array.from(actions.value?.querySelectorAll<HTMLElement>('.choices input, .choices button') ?? [])
  const index = items.indexOf(event.target as HTMLElement)
  items[(index + step + items.length) % items.length]?.focus()
}

function toggleSearch() {
  find.value = !find.value
  if (find.value && mode.value === 'Код') mode.value = 'Дерево и код'
}

function runCommand(run: () => void) {
  actions.value?.close()
  run()
}

function shortcut(event: KeyboardEvent) {
  if (tool.value || document.querySelector('dialog[open]') || !view?.dom.isConnected) return
  const key = [
    event.ctrlKey || event.metaKey ? 'Ctrl' : '',
    event.altKey ? 'Alt' : '',
    event.shiftKey ? 'Shift' : '',
    event.code.replace(/^(Key|Digit)/, ''),
  ]
    .filter(Boolean)
    .join('+')
  const command = commands.find((c) => c.key === key)
  if (command) {
    event.preventDefault()
    event.stopPropagation()
    command.run()
  }
}
onMounted(() => window.addEventListener('keydown', shortcut, true))
onBeforeUnmount(() => window.removeEventListener('keydown', shortcut, true))
</script>

<template>
  <section class="editor">
    <Tools v-if="tool" :initial="tool" :documents="documents ?? []" :active-id="documentId" :temporary="temporary ?? true" :mask="mask"
      @close="tool=undefined" @new-document="openResult" @jump="locate"/>
    <div class="bar tools">
      <div class="view-switch" role="group" aria-label="Режим просмотра">
        <button v-for="item in views" :key="item.name" :title="item.name" :aria-label="item.name"
          :disabled="!result.root && item.name !== 'Код'"
          :aria-pressed="(result.root ? mode : 'Код') === item.name" @click="mode = item.name">
          <component :is="item.icon" /><span>{{ item.name }}</span>
        </button>
      </div>
      <button title="Форматировать · Ctrl+Shift+F" aria-label="Форматировать" :disabled="!result.root" @click="format(false)">
        <Braces /><span>Форматировать</span>
      </button>
      <button title="Сжать в одну строку · Ctrl+Shift+M" aria-label="Сжать" :disabled="!result.root" @click="format(true)">
        <Minimize2 /><span>Сжать</span>
      </button>
      <button title="Отменить · Ctrl+Z" aria-label="Отменить" @click="undo(view)"><Undo2 /></button>
      <button title="Повторить · Ctrl+Y" aria-label="Повторить" @click="redo(view)"><Redo2 /></button>
      <button title="Найти и заменить · Ctrl+F" aria-label="Найти и заменить" @click="textSearch"><Search /><span>Поиск</span></button>
      <button title="Фильтр по ключам, значениям и типам" aria-label="Фильтр" :aria-pressed="find" @click="toggleSearch"><ListFilter /><span>Фильтр</span></button>
      <button title="Копировать весь документ" aria-label="Копировать всё" @click="copyAll"><Copy /><span>Копировать всё</span></button>
      <button title="Сведения о выбранном элементе" aria-label="Сведения об элементе" :aria-pressed="inspect" :disabled="!selected" @click="inspect = !inspect"><Info /></button>
      <button class="tool-open" title="Сравнить, создать код, проверить схему или преобразовать данные" @click="openTool('Сравнение')">Инструменты</button>
      <button class="command-open" title="Все команды · Ctrl+K" aria-label="Все команды" @click="show('Команды')"><Ellipsis /></button>
      <button v-if="result.error && text.trim()" class="primary" @click="preview('repair')">
        Исправить JSON
      </button>
    </div>
    <div v-if="find" class="bar">
      <input v-model="query" placeholder="Поиск по структуре" @keydown.enter="step(1)" />
      <select v-model="scope">
        <option value="all">Везде</option>
        <option value="keys">Ключи</option>
        <option value="values">Значения</option>
      </select>
      <select v-model="type">
        <option value="">Любой тип</option>
        <option v-for="t in ['object', 'array', 'string', 'number', 'boolean', 'null']" :key="t">
          {{ t }}
        </option>
      </select>
      <button :class="{ active: exact }" @click="exact = !exact">Aa</button>
      <button :class="{ active: regex }" @click="regex = !regex">.*</button>
      <label><input type="checkbox" v-model="filter" />Только совпадения</label>
      <span>{{ search.error || current + 1 + '/' + (search.nodes?.length ?? 0) }}</span>
      <button @click="step(-1)">↑</button><button @click="step(1)">↓</button>
    </div>
    <div v-if="selected && formats && inspect" class="bar inspector">
      <b>{{ keyOf(selected) }}</b> {{ selected.type }} · длина
      {{
        selected.children?.length ?? (selected.type === 'string' ? selected.value.length : selected.length)
      }}
      <code>{{ formats.JSONPath }}</code>
      <button @click="copyNode(selected, 'value')">Значение</button>
      <button @click="copy(formats.JSONPath)">Путь</button>
      <button @click="action('edit', selected)">Изменить</button>
    </div>
    <div class="panes" :class="{ single: mode === 'Дерево' }">
      <aside v-if="mode !== 'Код' && result.root && selected">
        <TreeNode
          :root="result.root"
          :selected="selected"
          :text="text"
          :matches="filter ? search.nodes : null"
          @select="select"
          @action="action"
          @move="move"
        />
      </aside>
      <div v-show="mode !== 'Дерево' || !result.root" ref="host" class="code"></div>
    </div>
    <div v-if="problems" class="issues">
      <button v-for="(problem, i) in result.problems" :key="i" @click="jump(problem.offset)">
        {{ problem.position }} · {{ problem.message }}
      </button>
    </div>
    <footer class="bar">
      <button v-if="result.problems.length" class="error" @click="problems = !problems">
        {{ result.problems.length }} ⚠ {{ result.error || result.warning }}
      </button>
      <span>{{ status || (result.root ? '✓ JSON' : '') }}</span>
      <small
        >{{ result.bytes }} Б · {{ result.lines }} стр. · глубина {{ result.depth }} · UTF-8 · 2
        пробела</small
      >
      <template v-if="selected && formats">
        <button v-if="nested(selected)" @click="action('preview', selected)">Раскрыть JSON</button>
        <button title="Копировать выбранный фрагмент как JSON" @click="copyNode(selected, 'json')">Копировать фрагмент</button>
        <button class="path" title="Копировать JSONPath" @click="copy(formats.JSONPath)">{{ formats.JSONPath }}</button>
        <button :title="formats['JSON Pointer']" @click="copy(formats['JSON Pointer'])">JSON Pointer</button>
      </template>
    </footer>
    <dialog ref="actions" :aria-label="dialog" :class="{ 'menu-dialog': dialog === 'Команды' || dialog === 'Действия с элементом' }" @close="!actions?.open && (dialog = '')">
      <div class="bar">
        <strong>{{ dialog }}</strong>
        <button class="close-panel" aria-label="Закрыть" @click="actions?.close()">×</button>
      </div>
      <div v-if="dialog === 'Команды'" class="choices palette"
        @keydown.down.prevent="moveFocus($event, 1)" @keydown.up.prevent="moveFocus($event, -1)">
        <input v-model="input" type="search" placeholder="Название команды" aria-label="Название команды"
          @keydown.enter.prevent="matchingCommands.length && runCommand(matchingCommands[0].run)" />
        <div class="menu-scroll">
          <p v-if="!matchingCommands.length">Команды не найдены</p>
          <section v-for="group in commandGroups" :key="group">
            <h4>{{ group }}</h4>
            <button v-for="cmd in matchingCommands.filter(c => c.group === group)" :key="cmd.title"
              :aria-label="cmd.title" @click="runCommand(cmd.run)">
              {{ cmd.title }} <kbd v-if="cmd.key">{{ cmd.key }}</kbd>
            </button>
          </section>
        </div>
      </div>
      <div v-else-if="dialog === 'Действия с элементом' && selected && formats" class="choices menu-scroll node-menu">
        <code class="element-path">{{ formats.JSONPath }}</code>
        <section>
          <button class="primary" @click="action('edit', selected)">Изменить</button>
        <button v-if="selected.parent?.type === 'property'" @click="action('rename', selected)">
          Переименовать
        </button>
          <button v-if="selected.children" @click="action('add', selected)">
          {{ selected.type === 'array' ? 'Добавить элемент' : 'Добавить свойство' }}
        </button>
          <button class="danger" v-if="selected.parent" @click="action('remove', selected)">Удалить</button>
        </section>
        <section>
          <h4>Копирование</h4>
          <button @click="copyNode(selected, 'value')">Копировать значение</button>
        <button @click="copyNode(selected, 'json')">Копировать как JSON</button>
        <button v-if="selected.parent?.type === 'property'" @click="copyNode(selected, 'key')">
          Копировать ключ
        </button>
        <button v-if="selected.parent?.type === 'property'" @click="copyNode(selected, 'pair')">
          Ключ и значение
        </button>
        <details>
          <summary>Копировать путь</summary>
          <button v-for="(value, name) in formats" :key="name" @click="copy(value)">{{ name }}</button>
        </details>
        </section>
        <section>
          <h4>Ветка</h4>
          <button @click="action('tab', selected)">Открыть ветку во вкладке</button>
        <button @click="openTool('Сравнение',selected)">Сравнить ветку…</button>
          <button @click="openTool('Проверка',selected)">Проверить ветку по схеме</button>
        <button @click="openTool('Конвертер',selected)">Преобразовать ветку…</button>
        <button @click="action('string', selected)">Преобразовать в строку</button>
        <button v-if="nested(selected)" @click="action('preview', selected)">Раскрыть JSON</button>
        <button v-if="selected.children || nested(selected)" @click="action('recursive', selected)">Раскрыть все вложенные JSON</button>
        </section>
        <section class="generate-actions">
          <h4>Создать код</h4>
          <button @click="openTool('Генератор',selected)" aria-label="Создать TypeScript">TypeScript</button>
        <button @click="openTool('Генератор',selected,'Zod')" aria-label="Создать Zod">Zod</button>
        <button @click="openTool('Генератор',selected,'TypeBox')" aria-label="Создать TypeBox">TypeBox</button>
        </section>
      </div>
      <form v-else-if="dialog !== 'Ошибка'" @submit.prevent="apply">
        <template v-if="dialog === 'Предпросмотр'">
          <p>Красным показано удаление, зелёным — добавление.</p>
          <ChangePreview :before="initial" :after="input" />
        </template>
        <template v-else-if="dialog !== 'Удалить узел?'">
          <input
            v-if="dialog === 'Добавить' && selected?.type === 'object'"
            v-model="property"
            placeholder="Имя свойства"
          />
          <textarea
            v-model="input"
            :placeholder="dialog === 'Переименовать' ? 'Имя свойства' : 'Значение JSON'"
          ></textarea>
        </template>
        <button type="button" @click="actions?.close()">Отмена</button>
        <button class="primary">Применить</button>
      </form>
      <p v-if="error" class="error">{{ error }}</p>
    </dialog>
  </section>
</template>
