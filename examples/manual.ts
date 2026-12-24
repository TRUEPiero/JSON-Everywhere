/// <reference types="bun" />

// Отдельный локальный стенд для ручной проверки. В расширение не входит.
const sample = String.raw`{"id":90071992547409931234,"items":[1,2],"nested":"{\"ok\":true}"}`

Bun.serve({
  hostname: '127.0.0.1',
  port: 4179,
  fetch(request) {
    const path = new URL(request.url).pathname
    if (path === '/json' || path === '/problem') {
      const type = path === '/json' ? 'application/json' : 'application/problem+json'
      return new Response(sample, { headers: { 'Content-Type': type } })
    }
    return new Response(`<!doctype html>
      <meta charset="utf-8">
      <title>Ручная проверка JSON Everywhere</title>
      <p><a href="/json">application/json</a> · <a href="/problem">application/problem+json</a></p>
      <p>Выделите содержимое следующей строки</p>
      <pre>${sample}</pre>
      <form onsubmit="event.preventDefault(); alert('Форма отправлена')">
        <textarea rows="12" cols="72">${sample}</textarea>
        <p><output>Поле не менялось</output></p>
      </form>
      <script>
        document.querySelector('textarea').oninput = () => {
          document.querySelector('output').textContent = 'Получено событие input'
        }
      </script>`, { headers: { 'Content-Type': 'text/html; charset=utf-8' } })
  },
})
console.log('Откройте http://127.0.0.1:4179/')
