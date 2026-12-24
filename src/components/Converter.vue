<script setup lang="ts">
import { computed, ref, watch, onMounted } from 'vue'
import { convertFrom, convertTo, inputs, formats, templateExport, extensions } from '../tools/convert'
import { excel, readExcel, table } from '../tools/tables'
import { download } from '../tools/ui'
import { read } from '../tools/data'

const props = defineProps<{ source: string; temporary: boolean; mask?: boolean }>()
const emit = defineEmits<{ newDocument: [text: string] }>()
const input = ref(props.source)
const from = ref('JSON')
const to = ref('YAML')
const result = ref('')
const workbook = ref<Blob>()
const error = ref('')
const status = ref('')
const tableName = ref('items')
const pattern = ref('{{#}}. {{/name}}')
const templates = ref<Record<string, string>>({})
const title = ref('')
const storage = computed(() => (props.temporary ? chrome.storage.session : chrome.storage.local))
const targets = computed(() => (from.value === 'JSON' ? [...formats, 'Шаблон'] : ['JSON']))
const ready = ref(false)

function reset() {
  ready.value = false
  result.value = ''
  workbook.value = undefined
  status.value = ''
  error.value = ''
}
watch([input, to, tableName, pattern], reset, { flush: 'sync' })
watch(
  from,
  () => {
    to.value = targets.value[0]
    if (from.value === 'Excel') input.value = ''
    reset()
  },
  { flush: 'sync' },
)

async function loadFile(event: Event) {
  const element = event.target as HTMLInputElement
  const file = element.files?.[0]
  if (!file) return
  try {
    input.value = from.value === 'Excel' ? await readExcel(file) : await file.text()
    await run()
  } catch (e) {
    error.value = String(e)
  }
  element.value = ''
}
async function run() {
  reset()
  const source = input.value
  try {
    const value = from.value === 'Excel' ? read(input.value) : convertFrom(input.value, from.value)
    if (to.value === 'Excel') {
      const file = await excel(value)
      if (to.value !== 'Excel' || input.value !== source) return
      workbook.value = file
      const { headers, cells } = table(value)
      result.value = [headers, ...cells.slice(0, 20)].map((r) => r.join('\t')).join('\n')
      status.value = 'Всего строк: ' + cells.length + '. В предпросмотре до 20.'
    } else
      result.value =
        to.value === 'Шаблон'
          ? templateExport(value, pattern.value)
          : convertTo(value, to.value, tableName.value)
    ready.value = true
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  }
}
function reverse() {
  const target = to.value
  const source = from.value
  const text = result.value
  from.value = target
  to.value = source
  input.value = text
  void run()
}
async function copy() {
  try {
    await navigator.clipboard.writeText(result.value)
    status.value = 'Скопировано'
  } catch {
    error.value = 'Нет доступа к буферу.'
  }
}
async function saveTemplate(remove = false) {
  const key = title.value.trim()
  if (!key) return
  const next = { ...templates.value, [key]: pattern.value }
  if (remove) delete next[key]
  try {
    await storage.value.set({ exportTemplates: next })
    templates.value = next
    status.value = remove ? 'Шаблон удалён' : 'Шаблон сохранён'
  } catch (e) {
    error.value = String(e)
  }
}
function chooseTemplate(event: Event) {
  const key = (event.target as HTMLSelectElement).value
  title.value = key
  if (key) pattern.value = templates.value[key]
}
onMounted(async () => {
  templates.value = (await storage.value.get('exportTemplates')).exportTemplates ?? {}
})
</script>
<template>
  <section class="converter-tool">
    <div class="tool-line">
      <select aria-label="Исходный формат" v-model="from">
        <option v-for="name in inputs" :key="name">{{ name }}</option>
      </select>
      →
      <select aria-label="Целевой формат" v-model="to">
        <option v-for="name in targets" :key="name">{{ name }}</option>
      </select>
      <button class="primary" @click="run">Преобразовать</button>
      <button
        v-if="ready && inputs.includes(to) && to !== 'Excel' && from !== 'Excel' && from !== 'PHP Serialized'"
        @click="reverse"
      >
        Обратно
      </button>
    </div>
    <label v-if="to === 'SQL INSERT'">Имя таблицы<input v-model="tableName" /></label>
    <div v-if="to === 'Шаблон'" class="rules">
      <div class="tool-line">
        <select aria-label="Шаблоны" @change="chooseTemplate">
          <option value="">Новый шаблон</option>
          <option v-for="(_, key) in templates" :key="key">{{ key }}</option>
        </select>
        <input v-model="title" placeholder="Название шаблона" />
        <button :disabled="!title.trim()" @click="saveTemplate()">Сохранить</button>
        <button v-if="Object.hasOwn(templates, title)" @click="saveTemplate(true)">Удалить</button>
      </div>
      <small v-pre
        >Для каждой строки массива: {{#}} — номер, {{/user/name}} — поле по JSON Pointer, {{}} — вся
        строка.</small
      >
      <textarea aria-label="Текст шаблона" v-model="pattern" />
    </div>
    <div class="tool-pair">
      <div>
        <label>Источник · {{ from }}</label>
        <input type="file" :accept="from === 'Excel' ? '.xlsx' : undefined" @change="loadFile" />
        <textarea
          v-model="input"
          :readonly="from === 'Excel'"
          aria-label="Текст источника"
          spellcheck="false"
        />
      </div>
      <div>
        <label>Результат · {{ to }}</label>
        <textarea readonly aria-label="Результат преобразования" :value="result" spellcheck="false" />
      </div>
    </div>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <p v-if="status" role="status">{{ status }}</p>
    <div v-if="ready" class="tool-line">
      <button class="primary" @click="download(workbook ?? result, 'result.' + (extensions[to] ?? 'txt'))">
        Скачать результат
      </button>
      <button v-if="!mask && !workbook" @click="copy">Копировать результат</button>
      <button v-if="to === 'JSON'" @click="emit('newDocument', result)">Открыть в редакторе</button>
      <small v-if="mask">Копирование отключено из-за маскирования. Файл содержит исходные данные.</small>
    </div>
  </section>
</template>
