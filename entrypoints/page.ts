import { defineUnlistedScript } from 'wxt/utils/define-unlisted-script'

export default defineUnlistedScript(() => {
  const context = globalThis as typeof globalThis & { jsonPageActive?: boolean }
  if (context.jsonPageActive) return
  context.jsonPageActive = true
  let target: EventTarget | null = null
  let opened = false

  document.addEventListener(
    'contextmenu',
    (event) => {
      target = event.composedPath()[0]
    },
    true,
  )

  chrome.runtime.onMessage.addListener((message) => {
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
    dialog.style.cssText =
      'border:0;padding:0;width:94vw;height:90vh;max-width:none;max-height:none;margin:auto;overflow:hidden'
    if (!field) dialog.style.cssText += ';width:100vw;height:100vh'
    frame.style.cssText = 'display:block;border:0;width:100%;height:100%'

    const { port1, port2 } = new MessageChannel()
    frame.onload = () => {
      frame.contentWindow?.postMessage({ original, editable: !!field }, new URL(frame.src).origin, [port2])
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

  function watchFields() {
    const buttons = new Map<HTMLTextAreaElement, HTMLButtonElement>()
    function update(field: HTMLTextAreaElement) {
      let button = buttons.get(field)
      let valid = !field.disabled && !field.readOnly && !!field.value.trim()
      if (valid) {
        try {
          JSON.parse(field.value)
        } catch {
          valid = false
        }
      }
      if (!valid) {
        button?.remove()
        buttons.delete(field)
        return
      }
      if (!button) {
        button = document.createElement('button')
        button.type = 'button'
        button.textContent = '{ } JSON'
        button.title = 'Открыть в JSON Everywhere'
        button.style.cssText =
          'position:fixed;z-index:2147483645;background:#126a63;color:white;border:0;border-radius:4px;padding:4px 8px;cursor:pointer;font:12px sans-serif'
        button.onclick = () => {
          if (!opened) openEditor(field.value, field)
        }
        buttons.set(field, button)
        document.documentElement.append(button)
      }
    }

    function position() {
      for (const [field, button] of buttons) {
        if (!field.isConnected) {
          button.remove()
          buttons.delete(field)
          continue
        }
        const rect = field.getBoundingClientRect()
        button.hidden = rect.width < 100 || rect.height < 40 || rect.bottom < 0 || rect.top > innerHeight
        button.style.top = rect.bottom - 30 + 'px'
        button.style.left = rect.right - 86 + 'px'
      }
    }

    function scan() {
      document.querySelectorAll('textarea').forEach(update)
      position()
    }
    scan()
    let timer = 0
    const schedule = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(scan, 180)
    }
    new MutationObserver((records) => {
      if (
        records.some((record) =>
          [...record.addedNodes, ...record.removedNodes].some(
            (node) => node instanceof Element && (node.matches('textarea') || node.querySelector('textarea')),
          ),
        )
      )
        schedule()
    }).observe(document.body, { childList: true, subtree: true })
    document.addEventListener(
      'input',
      (event) => {
        if (event.target instanceof HTMLTextAreaElement) schedule()
      },
      true,
    )
    window.addEventListener('scroll', position, true)
    window.addEventListener('resize', position)
  }

  if (document.contentType === 'text/html') {
    if (document.readyState === 'loading')
      document.addEventListener('DOMContentLoaded', watchFields, { once: true })
    else watchFields()
    return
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
