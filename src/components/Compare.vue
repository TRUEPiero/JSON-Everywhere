<script setup lang="ts">
import { ref, shallowRef, computed, watch, nextTick } from 'vue'
import type { DocumentData } from '../documents'
import { compare, defaults } from '../tools/compare'
import { read, print, pick } from '../tools/data'
import { download } from '../tools/ui'
import ChangePreview from './ChangePreview.vue'

const props = defineProps<{ source: string; documents: DocumentData[]; activeId?: string }>()
const left = ref(props.source)
const initialRight = props.documents.find((doc) => doc.id !== props.activeId)
const right = ref(initialRight?.text ?? '')
const documentId = ref(initialRight?.id ?? '')
const branches = ref(false)

function swap() {
  const text = left.value
  left.value = right.value
  right.value = text
  const path = first.value
  first.value = second.value
  second.value = path
  documentId.value = ''
}
const first = ref('')
const second = ref('')
const onlyChanges = ref(true)
const settings = ref({ ...defaults })
const error = ref('')
const rules = ref<HTMLDetailsElement>()
const summary = ref<HTMLElement>()
const result = shallowRef<ReturnType<typeof compare>>()
const rows = computed(
  () => result.value?.rows.filter((row) => !onlyChanges.value || row.state !== 'same') ?? [],
)
const signs = { added: '+', removed: '−', changed: '≠', same: '=' }
watch(
  [left, right, first, second, branches, settings],
  () => {
    result.value = undefined
    error.value = ''
  },
  { deep: true },
)

function run() {
  error.value = ''
  try {
    result.value = compare(
      pick(read(left.value), branches.value ? first.value : ''),
      pick(read(right.value), branches.value ? second.value : ''),
      settings.value,
    )
    if (rules.value) rules.value.open = false
    void nextTick(() => summary.value?.scrollIntoView({ block: 'nearest' }))
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e)
  }
}
function load(event: Event) {
  const select = event.target as HTMLSelectElement
  const doc = props.documents.find((d) => d.id === select.value)
  right.value = doc?.text ?? ''
  documentId.value = select.value
}
</script>
<template>
  <section class="compare-tool">
    <div class="tool-line comparison-options">
      <label><input type="checkbox" v-model="branches" /> Сравнить ветки</label>
      <button @click="swap">⇄ Поменять местами</button>
    </div>
    <div class="tool-pair">
      <div>
        <label for="left-json">Первый JSON</label
        ><textarea id="left-json" aria-label="Исходный JSON" v-model="left" spellcheck="false" />
        <input
          v-if="branches"
          v-model="first"
          placeholder="Ветка, например /data/users"
          aria-label="Первая ветка"
        />
      </div>
      <div>
        <div class="second-source">
          <label for="right-json">Второй JSON</label>
          <select :value="documentId" aria-label="Второй документ" @change="load">
            <option value="" disabled>Ввести вручную</option>
            <option v-for="(doc, i) in documents" :key="doc.id" :value="doc.id">
              {{ i + 1 }} · {{ doc.name }}
            </option>
          </select>
        </div>
        <textarea
          id="right-json"
          aria-label="Второй JSON"
          @input="documentId = ''"
          v-model="right"
          placeholder="Вставьте второй JSON"
          spellcheck="false"
        />
        <input
          v-if="branches"
          v-model="second"
          placeholder="Ветка, например /data/users"
          aria-label="Вторая ветка"
        />
      </div>
    </div>
    <div class="tool-line">
      <button class="primary" @click="run">Сравнить</button>
      <label><input type="checkbox" v-model="settings.structure" /> Структура API</label>
      <label><input type="checkbox" v-model="onlyChanges" /> Только различия</label>
    </div>
    <details ref="rules" class="rules">
      <summary>Правила сравнения</summary>
      <template v-if="!settings.structure">
        <label><input type="checkbox" v-model="settings.unorderedKeys" /> Игнорировать порядок ключей</label>
        <label
          ><input type="checkbox" v-model="settings.unorderedArrays" /> Игнорировать порядок массива</label
        >
        <label><input type="checkbox" v-model="settings.ignoreCase" /> Игнорировать регистр строк</label>
        <div class="tool-pair">
          <label>Сопоставить по полю<input v-model="settings.matchKey" placeholder="id" /></label>
          <label>Числовой допуск<input v-model="settings.tolerance" inputmode="decimal" /></label>
        </div>
      </template>
      <label
        >Исключить поля или пути через запятую<input
          v-model="settings.exclude"
          placeholder="requestId, $.data[*].updatedAt"
      /></label>
    </details>
    <p v-if="error" class="error" role="alert">{{ error }}</p>
    <template v-if="result">
      <div ref="summary" class="tool-line totals">
        <b>Добавлено {{ result.counts.added }}</b
        ><b>Удалено {{ result.counts.removed }}</b
        ><b>Изменено {{ result.counts.changed }}</b>
        <button v-if="!settings.structure" @click="download(print(result.patch, true), 'changes.patch.json')">
          Скачать JSON Patch
        </button>
      </div>
      <small v-if="settings.structure"
        >Сравниваются схемы, полученные из всех элементов. Пути относятся к схемам.</small
      >
      <small v-else
        >Патч применяется к выбранной исходной ветке. Порядок ключей объекта в JSON Patch не задаётся.</small
      >
      <p v-if="!rows.length">Различий нет</p>
      <article v-for="(row, i) in rows" :key="i" class="difference">
        <b>{{ signs[row.state] }} {{ row.path }}</b>
        <ChangePreview :before="row.before" :after="row.after" />
      </article>
    </template>
  </section>
</template>
