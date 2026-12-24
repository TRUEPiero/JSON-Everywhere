<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, watch } from 'vue'
import type { Node } from 'jsonc-parser'
import { children, keyOf, nested } from '../operations'
import { paths, raw } from '../json'
import { Plus, Pencil, Copy, Ellipsis, Star, Trash2 } from 'lucide-vue-next'

const props = defineProps<{ root: Node; selected: Node; text: string; matches: Node[] | null }>()
const emit = defineEmits<{
  select: [node: Node]
  action: [name: string, node: Node]
  move: [source: Node, target: Node]
}>()
const tree = ref<HTMLElement>()
const depth = ref(1)
const expanded = ref(new Map<number, boolean>())
const pinned = ref(new Set<string>())
const dragged = shallowRef<Node>()

function parent(node: Node) {
  return node.parent?.type === 'property' ? node.parent.parent : node.parent
}

function ancestors(node: Node) {
  const result: Node[] = []
  for (let p = parent(node); p; p = parent(p)) result.push(p)
  return result
}

const rows = computed(() => {
  const visible = props.matches && new Set(props.matches.flatMap((node) => [node, ...ancestors(node)]))
  const list: { node: Node; level: number; open: boolean; path: string; value: string; inner: boolean }[] = []
  function visit(node: Node, level: number) {
    if (visible && !visible.has(node)) return
    const path = paths(node).pointer
    const open = !!visible || (expanded.value.get(node.offset) ?? level < depth.value)
    const value = node.children
      ? (node.type === 'array' ? '[] ' : '{} ') + node.children.length
      : raw(props.text, node)
    list.push({ node, level, open, path, value, inner: !!nested(node) })
    if (open) children(node).forEach((child) => visit(child, level + 1))
  }
  visit(props.root, 0)
  return list
})

function reveal(node: Node, focus = false) {
  for (const p of ancestors(node)) expanded.value.set(p.offset, true)
  void nextTick(() => {
    const row = tree.value?.querySelector<HTMLElement>('[data-offset="' + node.offset + '"]')
    if (focus) row?.focus()
    row?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  })
}
watch(
  () => props.selected,
  (node) => reveal(node),
  { immediate: true },
)

function jump(node?: Node) {
  if (!node) return
  emit('select', node)
  reveal(node, true)
}

function collapseOthers() {
  const selected = props.selected
  const p = parent(selected)
  if (p) for (const sibling of children(p)) expanded.value.set(sibling.offset, sibling === selected)
}

function keyboard(event: KeyboardEvent, index: number) {
  const { node, open } = rows.value[index]
  switch (event.key) {
    case 'ArrowDown':
      jump(rows.value[index + 1]?.node)
      break
    case 'ArrowUp':
      jump(rows.value[index - 1]?.node)
      break
    case 'ArrowRight':
      if (!open) expanded.value.set(node.offset, true)
      else if (node.children?.length) jump(rows.value[index + 1]?.node)
      break
    case 'ArrowLeft':
      if (open && node.children) expanded.value.set(node.offset, false)
      else jump(parent(node))
      break
    case 'Enter':
      emit('action', 'edit', node)
      break
    case 'Delete':
      if (node.parent) emit('action', 'remove', node)
      break
    case 'c':
      if (event.ctrlKey || event.metaKey) emit('action', 'value', node)
      else return
      break
    default:
      return
  }
  event.preventDefault()
}

function pin(node: Node) {
  const key = paths(node).pointer
  if (pinned.value.has(key)) pinned.value.delete(key)
  else pinned.value.add(key)
}

function findPin(path: string) {
  let node: Node | undefined = props.root
  if (path)
    for (const key of path.slice(1).split('/')) {
      if (!node) return
      node = children(node).find(
        (child) => String(keyOf(child)) === key.replaceAll('~1', '/').replaceAll('~0', '~'),
      )
    }
  jump(node)
}

function drop(node: Node) {
  if (dragged.value) emit('move', dragged.value, node)
  dragged.value = undefined
}
</script>

<template>
  <div v-if="root.children?.length" class="bar tree-settings">
    <select aria-label="Раскрытие дерева" title="Сколько уровней показать в дереве" v-model="depth" @change="expanded.clear()">
      <option v-for="level in [0, 1, 2, 3, 4, 5, 10, 9999]" :key="level" :value="level">
        {{ level === 9999 ? 'Раскрыть всё' : level === 0 ? 'Свернуть всё' : 'Раскрыть до уровня ' + level }}
      </option>
    </select>
    <button v-if="selected.parent && !matches" title="Свернуть остальные ветки на этом уровне" @click="collapseOthers">Свернуть другие ветки</button>
    <button v-for="path in pinned" :key="path" class="active path" @click="findPin(path)">
      ★ {{ path || '$' }}
    </button>
  </div>
  <div ref="tree" class="tree" role="tree">
    <div
      v-for="({ node, level, open, value, inner, path }, index) in rows"
      :key="node.offset"
      :data-offset="node.offset"
      role="treeitem"
      :aria-level="level + 1"
      :aria-selected="node === selected"
      :aria-expanded="node.children ? open : undefined"
      :tabindex="node === selected || (!index && matches) ? 0 : -1"
      class="row"
      :class="{ active: node === selected, blank: node.value === '' || node.children?.length === 0 }"
      :style="{ paddingLeft: level * 16 + 6 + 'px' }"
      :draggable="!!node.parent"
      @dragstart="dragged = node"
      @dragend="dragged = undefined"
      @dragover.prevent
      @drop.prevent="drop(node)"
      @click="emit('select', node)"
      @dblclick="emit('action', 'edit', node)"
      @contextmenu.prevent="emit('action', 'menu', node)"
      @keydown="keyboard($event, index)"
    >
      <button v-if="node.children?.length" :title="open?'Свернуть':'Раскрыть'" tabindex="-1" @click.stop="expanded.set(node.offset, !open)">
        {{ open ? '▾' : '▸' }}
      </button>
      <b>{{ !node.parent ? 'Документ' : node.parent.type === 'property' ? JSON.stringify(keyOf(node)) : keyOf(node) }}</b>
      <span :class="node.type">{{ value.slice(0, 100) }}{{ value.length > 100 ? '…' : '' }}</span>
      <button v-if="inner" class="active" @click.stop="emit('action', 'preview', node)">JSON</button>
      <span class="quick" @dblclick.stop @keydown.stop>
        <button v-if="node.children" :title="node.type === 'array' ? 'Добавить элемент' : 'Добавить свойство'" @click.stop="emit('action','add',node)"><Plus /></button>
        <button title="Изменить значение" @click.stop="emit('action','edit',node)"><Pencil /></button>
        <button title="Копировать значение" @click.stop="emit('action','value',node)"><Copy /></button>
        <button v-if="node.parent" :title="pinned.has(path)?'Убрать из избранного':'Добавить в избранное'" @click.stop="pin(node)"><Star :fill="pinned.has(path)?'currentColor':'none'"/></button>
        <button v-if="node.parent" title="Удалить с подтверждением" @click.stop="emit('action','remove',node)"><Trash2 /></button>
        <button title="Другие действия" @click.stop="emit('action','menu',node)"><Ellipsis /></button>
      </span>
    </div>
  </div>
</template>
