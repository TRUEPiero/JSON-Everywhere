<script setup lang="ts">
import { computed } from 'vue'
import { diffWordsWithSpace } from 'diff'
const props = defineProps<{ before: string; after: string }>()
const changes = computed(() => diffWordsWithSpace(props.before, props.after, { maxEditLength: 1500 }))
</script>
<template>
  <pre
    v-if="changes"
  ><span v-for="(part,i) in changes" :key="i" :class="{added:part.added,removed:part.removed}">{{ part.value }}</span></pre>
  <template v-else
    ><b>Было</b>
    <pre>{{ before }}</pre>
    <b>Станет</b>
    <pre>{{ after }}</pre>
  </template>
</template>
