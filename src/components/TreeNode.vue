<script setup lang="ts">
import { computed, ref, watch, nextTick } from 'vue'
import type { Node } from 'jsonc-parser'
import { raw, valueOfNode } from '../json'

const props = defineProps<{
  node: Node
  selected: Node
  text: string
  label: string
  select: (node: Node) => void
}>()

const row = ref<HTMLButtonElement>()
const expanded = ref(!props.node.parent)
const active = computed(() => props.node === props.selected)
const branch = computed(() => ['array', 'object'].includes(props.node.type))

watch(() => props.selected, async selected => {
  const { offset, length } = props.node
  if (selected.offset > offset && selected.offset < offset + length) expanded.value = true
  if (active.value) {
    await nextTick()
    row.value?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }
}, { immediate: true })
</script>

<template>
  <div class="item">
    <button ref="row" class="row" :class="{ active }" @click="select(node)">
      <span v-if="branch" @click.stop="expanded = !expanded">{{ expanded ? '▾' : '▸' }}</span>
      <b>{{ label }}</b>
      <small v-if="branch">{{ node.type === 'array' ? '[]' : '{}' }} {{ node.children?.length }}</small>
      <span v-else :class="node.type">{{ raw(text, node).slice(0, 100) }}</span>
    </button>
    <div v-if="branch && expanded" class="children">
      <TreeNode v-for="(child, index) in node.children" :key="index"
        :node="valueOfNode(child)" :text="text" :selected="selected" :select="select"
        :label="child.type === 'property' ? raw(text, child.children![0]) : String(index)" />
    </div>
  </div>
</template>
