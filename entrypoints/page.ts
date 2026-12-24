import { defineUnlistedScript } from 'wxt/utils/define-unlisted-script'

export default defineUnlistedScript(() => {
  let target: EventTarget | null = null
  let opened = false

  document.addEventListener('contextmenu', event => {
    target = event.composedPath()[0]
  }, true)

  chrome.runtime.onMessage.addListener(message => {
    if (message !== 'edit' || opened) return
    const field = target ?? document.activeElement
    if (!(field instanceof HTMLTextAreaElement) || field.disabled || field.readOnly) {
      alert('Выберите доступное для редактирования поле textarea.')
      return
    }
    openEditor(field.value, field)
  })

  function openEditor(original: string, field?: HTMLTextAreaElement) {
    opened = true
    const dialog = document.createElement('dialog')
    const frame = document.createElement('iframe')
    frame.src = chrome.runtime.getURL('inline.html')
    frame.title = 'JSON Everywhere'
    frame.allow = 'clipboard-write'
    dialog.style.cssText = 'border:0;padding:0;width:94vw;height:90vh;max-width:none;max-height:none;margin:auto;overflow:hidden'
    if (!field) dialog.style.cssText += ';width:100vw;height:100vh'
    frame.style.cssText = 'display:block;border:0;width:100%;height:100%'

    const { port1, port2 } = new MessageChannel()
    frame.onload = () => {
      frame.contentWindow?.postMessage(
        { original, editable: !!field }, new URL(frame.src).origin, [port2],
      )
    }
    dialog.onclose = () => {
      port1.close()
      dialog.remove()
      opened = false
      target = null
    }
    port1.onmessage = ({ data }) => {
      if (data.type === 'apply' && field) {
        if (!field.isConnected || field.disabled || field.readOnly) {
          alert('Поле больше недоступно.')
          return
        }
        if (field.value !== original && !confirm('Поле изменилось на странице. Перезаписать его?')) return
        const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!
        setter.call(field, data.text)
        field.dispatchEvent(new Event('input', { bubbles: true }))
        field.dispatchEvent(new Event('change', { bubbles: true }))
      }
      dialog.close()
    }

    dialog.append(frame)
    document.documentElement.append(dialog)
    dialog.showModal()
  }

  if (window !== window.top || !/^application\/(?:json|[^;]+\+json)$/i.test(document.contentType)) return

  function displayPage() {
    const source = document.querySelector('pre') ?? document.body
    if (source && !opened) openEditor(source.textContent ?? '')
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', displayPage, { once: true })
  } else displayPage()
})
