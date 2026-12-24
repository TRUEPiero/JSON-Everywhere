import Decimal from 'decimal.js'
import { isLosslessNumber } from 'lossless-json'
import { infer, pointer, print, read, record, schema, type Value } from './data'

export const defaults = {
  structure: false,
  unorderedKeys: true,
  unorderedArrays: false,
  matchKey: '',
  exclude: '',
  ignoreCase: false,
  tolerance: '0',
}
type Options = typeof defaults
type Path = (string | number)[]
type State = 'added' | 'removed' | 'changed' | 'same'
export interface Difference {
  state: State
  path: string
  before: string
  after: string
}
type Patch = { op: 'add' | 'remove' | 'replace' | 'move'; path: string; from?: string; value?: Value }

function display(path: Path) {
  return (
    '$' +
    path
      .map((key) =>
        typeof key === 'number'
          ? '[' + key + ']'
          : /^[A-Za-z_$][\w$]*$/.test(key)
            ? '.' + key
            : '[' + JSON.stringify(key) + ']',
      )
      .join('')
  )
}

function excluded(patterns: string[], path: Path) {
  const label = display(path)
  return patterns.some(
    (pattern) =>
      pattern === path.at(-1) ||
      pattern === pointer(path) ||
      pattern === label ||
      pattern === label.replace(/\[\d+\]/g, '[*]'),
  )
}

export function compare(left: Value, right: Value, settings: Partial<Options> = {}) {
  const options = { ...defaults, ...settings }
  const patterns = options.exclude
    .split(/[,\n]/)
    .map((s) => s.trim())
    .filter(Boolean)
  const tolerance = new Decimal(options.tolerance || '0')
  if (!tolerance.isFinite() || tolerance.isNegative())
    throw new Error('Допуск должен быть неотрицательным числом.')
  const rows: Difference[] = []
  const patch: Patch[] = []
  const counts = { added: 0, removed: 0, changed: 0, same: 0 }

  function row(state: State, path: Path, before?: Value, after?: Value, note = '') {
    counts[state]++
    rows.push({ state, path: display(path) + note, before: print(before), after: print(after) })
  }

  function equal(a: Value, b: Value) {
    if (isLosslessNumber(a) && isLosslessNumber(b)) {
      const first = new Decimal(a.value)
      return first.eq(b.value) || (!tolerance.isZero() && first.minus(b.value).abs().lte(tolerance))
    }
    if (!options.structure && options.ignoreCase && typeof a === 'string' && typeof b === 'string') {
      return a.toLowerCase() === b.toLowerCase()
    }
    return a === b
  }

  function filter(value: Value, path: Path): Value {
    if (Array.isArray(value)) return value.map((v, i) => filter(v, [...path, i]))
    if (!record(value)) return value
    return Object.fromEntries(
      Object.entries(value)
        .filter(([k]) => !excluded(patterns, [...path, k]))
        .map(([k, v]) => [k, filter(v, [...path, k])]),
    )
  }

  function visit(a: Value | undefined, b: Value | undefined, path: Path) {
    if (!options.structure && excluded(patterns, path)) return
    const location = pointer(path)
    if (a === undefined || b === undefined) {
      const before = !options.structure && a !== undefined ? filter(a, path) : a
      const after = !options.structure && b !== undefined ? filter(b, path) : b
      row(a === undefined ? 'added' : 'removed', path, before, after)
      patch.push(
        after === undefined ? { op: 'remove', path: location } : { op: 'add', path: location, value: after },
      )
      return
    }
    if (Array.isArray(a) && Array.isArray(b)) return arrays(a, b, path)
    if (record(a) && record(b)) {
      const keys = Object.keys(a)
      const other = Object.keys(b)
      if (!options.unorderedKeys && !options.structure) {
        const common = (key: string) =>
          Object.hasOwn(a, key) && Object.hasOwn(b, key) && !excluded(patterns, [...path, key])
        if (print(keys.filter(common)) !== print(other.filter(common))) {
          row('changed', path, keys.filter(common), other.filter(common), ' · порядок ключей')
        }
      }
      if (!keys.length && !other.length) row('same', path, a, b)
      for (const key of new Set([...keys, ...other])) {
        visit(Object.hasOwn(a, key) ? a[key] : undefined, Object.hasOwn(b, key) ? b[key] : undefined, [
          ...path,
          key,
        ])
      }
      return
    }
    if (equal(a, b)) row('same', path, a, b)
    else {
      const before = options.structure ? a : filter(a, path)
      const after = options.structure ? b : filter(b, path)
      row('changed', path, before, after)
      patch.push({ op: 'replace', path: location, value: after })
    }
  }

  function arrays(a: Value[], b: Value[], path: Path) {
    if (!a.length && !b.length) row('same', path, a, b)
    const key = options.structure ? '' : options.matchKey.trim()
    const byKey = key && [...a, ...b].some((item) => record(item) && Object.hasOwn(item, key))
    function identity(item: Value) {
      if (!record(item) || !Object.hasOwn(item, key) || record(item[key]) || Array.isArray(item[key])) {
        throw new Error(display(path) + ' — у каждого элемента нужен скалярный ключ ' + key)
      }
      return print(item[key])
    }
    if (byKey)
      for (const list of [a, b]) {
        if (new Set(list.map(identity)).size !== list.length)
          throw new Error(display(path) + ' — поле ' + key + ' не уникально')
      }
    // Индексы патча относятся к промежуточному массиву после предыдущих операций.
    const working = [...a]
    if (byKey && !options.unorderedArrays) {
      const desired = new Set(b.map(identity))
      for (let i = working.length - 1; i >= 0; i--) {
        if (!desired.has(identity(working[i]))) {
          visit(working[i], undefined, [...path, i])
          working.splice(i, 1)
        }
      }
      b.forEach((value, i) => {
        const j = working.findIndex((v) => identity(v) === identity(value))
        if (j < 0) {
          visit(undefined, value, [...path, i])
          working.splice(i, 0, value)
          return
        }
        if (j !== i) {
          row('changed', [...path, i], String(j), String(i), ' · позиция')
          patch.push({ op: 'move', from: pointer([...path, j]), path: pointer([...path, i]) })
          working.splice(i, 0, working.splice(j, 1)[0])
        }
        visit(working[i], value, [...path, i])
      })
      return
    }

    if (options.unorderedArrays && !options.structure) {
      const remaining = [...b]
      const missing: number[] = []
      a.forEach((item, i) => {
        const index = remaining.findIndex((candidate) => {
          if (byKey) return identity(item) === identity(candidate)
          if (equal(item, candidate)) return true
          if (!record(item) && !Array.isArray(item)) return false
          return compare(filter(item, [...path, i]), filter(candidate, [...path, i]), {
            ...options,
            exclude: '',
          }).rows.every((r) => r.state === 'same')
        })
        if (index < 0) missing.push(i)
        else visit(item, remaining.splice(index, 1)[0], [...path, i])
      })
      for (const i of missing.reverse()) visit(a[i], undefined, [...path, i])
      remaining.forEach((v, i) => visit(undefined, v, [...path, a.length - missing.length + i]))
      return
    }
    b.forEach((v, i) => visit(a[i], v, [...path, i]))
    for (let i = a.length - 1; i >= b.length; i--) visit(a[i], undefined, [...path, i])
  }

  const contract = (value: Value) => read(print(schema(infer([filter(value, [])]))))
  if (options.structure) visit(contract(left), contract(right), [])
  else visit(left, right, [])
  return { rows, counts, patch: options.structure ? [] : patch }
}
