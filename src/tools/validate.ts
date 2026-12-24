import { Validator, type Schema } from '@cfworker/json-schema'
import { findNodeAtLocation } from 'jsonc-parser'
import { analyze } from '../json'
import { read } from './data'

function describe(message: string) {
  return message
    .replace(/^Instance type "(.+)" is invalid\. Expected "(.+)"\.$/, 'Получен тип $1, ожидается $2.')
    .replace(/^Instance does not have required property "(.+)"\.$/, 'Отсутствует обязательное поле «$1».')
    .replace(/^Property "(.+)" does not match schema\.$/, 'Поле «$1» не соответствует схеме.')
    .replace(/^String is too short/, 'Слишком короткая строка')
    .replace(/^String is too long/, 'Слишком длинная строка')
    .replace(' is less than ', ' меньше ')
    .replace(' is greater than ', ' больше ')
}

export function validate(text: string, schemaText: string) {
  const result = analyze(text)
  if (!result.root || result.warning) throw new Error(result.error || result.warning)
  read(schemaText)
  const schema = JSON.parse(schemaText) as Schema | boolean
  if (typeof schema !== 'boolean' && (!schema || Array.isArray(schema) || typeof schema !== 'object')) {
    throw new Error('Вставьте JSON Schema в виде объекта или логического значения.')
  }
  const draft = typeof schema === 'object' ? (schema.$schema ?? '') : ''
  const validator = new Validator(schema, draft.includes('draft-07') ? '7' : '2020-12', false)
  const { errors } = validator.validate(JSON.parse(text))
  return errors.map((issue) => {
    const location = decodeURIComponent(issue.instanceLocation.replace(/^#/, ''))
    const keys = location
      .split('/')
      .slice(1)
      .map((key) => key.replaceAll('~1', '/').replaceAll('~0', '~'))
    let node = result.root!
    for (const key of keys) {
      const child = findNodeAtLocation(node, [node.type === 'array' ? Number(key) : key])
      if (!child) break
      node = child
    }
    return { path: location || '/', message: describe(issue.error), offset: node.offset }
  })
}
