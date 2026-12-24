import { jsonrepair } from 'jsonrepair'
import JSON5 from 'json5'
import { analyze, render } from './json'
import { unescapeText } from './operations'

// Преобразуем только отдельные лексемы JSON5. Разбор всего объекта в JS
// уничтожил бы повторные ключи и округлил длинные числа.
function normalizeJson5(text: string) {
  const tokens =
    /"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|\/\/[^\r\n]*|\/\*[\s\S]*?\*\/|[+-]?0[xX][a-fA-F0-9]+|[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?|[\p{L}_$][\p{L}\d_$]*/gu
  return text.replace(tokens, (token, offset) => {
    if (token.startsWith('/')) return ' '
    if (/^['"]/.test(token)) return JSON.stringify(JSON5.parse(token))
    if (/^\s*:/.test(text.slice(offset + token.length))) return JSON.stringify(token)
    if (/^[+-]?0x/i.test(token)) {
      return (token.startsWith('-') ? '-' : '') + BigInt(token.replace(/^[+-]/, '')).toString()
    }
    if (/^(NaN|Infinity)$/.test(token)) throw new Error('Укажите замену NaN или Infinity вручную.')
    return token
      .replace(/^\+/, '')
      .replace(/^(-?)\./, '$10.')
      .replace(/\.(?=e|$)/i, '.0')
  })
}

export function repair(text: string) {
  let source = text.replace(/^\uFEFF/, '').trim()
  if (/^[{[]\s*\\"/.test(source)) {
    try {
      source = unescapeText(source)
    } catch {
      /* Смешанное экранирование обработает jsonrepair. */
    }
  }
  if (!analyze(source).root) {
    try {
      source = normalizeJson5(source)
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error
    }
    source = jsonrepair(source)
  }
  const { root, error } = analyze(source)
  if (!root) throw new Error(error)
  return render(source, root)
}
