import { createApp } from 'vue'
import Inline from '../../src/components/Inline.vue'
import '../../src/styles/main.css'

window.addEventListener('message', event => {
  if (event.source !== parent || !event.ports[0] || typeof event.data?.original !== 'string') return
  createApp(Inline, {
    original: event.data.original,
    editable: !!event.data.editable,
    port: event.ports[0],
  }).mount('#app')
}, { once: true })
