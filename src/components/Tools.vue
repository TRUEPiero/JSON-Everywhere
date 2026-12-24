<script setup lang="ts">
import { ref, computed, onMounted, watch } from 'vue'
import { tools, download, type Tool } from '../tools/ui'
import type { DocumentData } from '../documents'
import { read } from '../tools/data'
import { generate, generators, type Generator, codeExtensions } from '../tools/generate'
import Compare from './Compare.vue'
import Converter from './Converter.vue'
import '../styles/tools.css'

const props = defineProps<{
  initial: { name: Tool; text: string; offset: number; format: string }
  documents: DocumentData[]
  activeId?: string
  mask?: boolean
  temporary: boolean
}>()
const emit = defineEmits<{ close: []; jump: [offset: number]; newDocument: [text: string] }>()
const box = ref<HTMLDialogElement>()
const tab = ref(props.initial.name)
const format = ref(props.initial.format as Generator)
const name = ref('ResponseData')
const output = ref('')
const schemaText = ref('')
const error = ref('')
const success = ref('')
const issues = ref<{ path: string; offset: number; message: string }[]>([])
const schemaOutput = computed(() => ['JSON Schema', 'OpenAPI Schema'].includes(format.value))
function build() {
  error.value = ''
  success.value = ''
  try {
    output.value = generate(read(props.initial.text), format.value, name.value)
  } catch (e) {
    output.value = ''
    error.value = e instanceof Error ? e.message : String(e)
  }
}
function checkGenerated() {
  schemaText.value = output.value
  tab.value = 'Проверка'
}
async function check() {
  try {
    error.value = ''
    success.value = ''
    issues.value = []
    const { validate } = await import('../tools/validate')
    issues.value = validate(props.initial.text, schemaText.value)
    if (!issues.value.length) success.value = 'Документ соответствует схеме'
  } catch (e) {
    error.value = String(e)
  }
}
function chooseSchema(event: Event) {
  const select = event.target as HTMLSelectElement
  schemaText.value = props.documents.find((d) => d.id === select.value)?.text ?? ''
  select.value = ''
}
async function copy() {
  try {
    await navigator.clipboard.writeText(output.value)
    success.value = 'Скопировано'
  } catch {
    error.value = 'Выделите результат и нажмите Ctrl+C.'
  }
}
watch([format, name], build)
watch(tab, () => {
  error.value = ''
  success.value = ''
  if (tab.value === 'Генератор' && !output.value) build()
})
watch(schemaText, () => {
  issues.value = []
  success.value = ''
  error.value = ''
})
onMounted(() => {
  box.value?.showModal()
  if (tab.value === 'Генератор') build()
})
</script>
<template>
  <dialog ref="box" class="workbench" aria-label="Инструменты JSON" @close="emit('close')">
    <header class="tool-line">
      <button v-for="item in tools" :key="item" :aria-pressed="tab === item" :class="{ active: tab === item }" @click="tab = item">
        {{ item }}
      </button>
      <button class="close-panel" aria-label="Закрыть инструменты" @click="box?.close()">×</button>
    </header>
    <div class="tool-content">
      <Compare
        v-show="tab === 'Сравнение'"
        :source="initial.text"
        :documents="documents"
        :active-id="activeId"
      />
      <Converter
        v-show="tab === 'Конвертер'"
        :source="initial.text"
        :temporary="temporary"
        :mask="mask"
        @new-document="emit('newDocument', $event)"
      />
      <template v-if="tab === 'Генератор'">
        <div class="tool-line">
          <select aria-label="Формат кода" v-model="format">
            <option v-for="target in generators" :key="target">{{ target }}</option>
          </select>
          <input v-model="name" aria-label="Имя модели" placeholder="Имя модели" />
          <button @click="build">Сгенерировать заново</button>
        </div>
        <p>
          Черновик по образцу. Проверьте имена полей, типы чисел, необязательные свойства и ключи БД перед
          использованием.
        </p>
        <textarea v-model="output" aria-label="Сгенерированный код" class="large" spellcheck="false" />
        <div class="tool-line">
          <button class="primary" :disabled="!output" @click="copy">Копировать код</button>
          <button :disabled="!output" @click="download(output, 'model.' + codeExtensions[format])">
            Скачать
          </button>
          <button v-if="format === 'JSON Schema'" @click="checkGenerated">Проверить документ</button>
          <button v-if="schemaOutput" @click="emit('newDocument', output)">Открыть в редакторе</button>
        </div>
      </template>
      <template v-else-if="tab === 'Проверка'">
        <p>
          Проверка исходного JSON по схеме Draft 7 или 2020-12. Числовые ограничения вычисляются в пределах
          точности JavaScript.
        </p>
        <select aria-label="Выбрать схему" @change="chooseSchema">
          <option value="">Вставить или выбрать схему</option>
          <option v-for="(doc, i) in documents" :key="doc.id" :value="doc.id">
            {{ i + 1 }} · {{ doc.name }}
          </option>
        </select>
        <textarea
          v-model="schemaText"
          aria-label="Схема проверки"
          placeholder="Вставьте JSON Schema"
          spellcheck="false"
        />
        <button class="primary" @click="check">Проверить</button>
        <div class="choices">
          <button v-for="(issue, i) in issues" :key="i" @click="emit('jump', initial.offset + issue.offset)">
            <b>{{ issue.path }}</b> · {{ issue.message }}
          </button>
        </div>
      </template>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <p v-if="success" role="status">{{ success }}</p>
    </div>
  </dialog>
</template>
