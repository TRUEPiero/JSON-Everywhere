import type { Shape } from './data'
import type { Generator } from './generate'
import { capital, identifier } from './names'

type Target = Exclude<Generator, 'TypeScript' | 'Zod' | 'TypeBox' | 'JSON Schema' | 'OpenAPI Schema'>
// Строка, число, логическое значение, произвольное значение.
const primitives: Record<Target, string[]> = {
  Prisma: ['String', 'Float', 'Boolean', 'Json'],
  'SQL CREATE TABLE': ['TEXT', 'NUMERIC', 'BOOLEAN', 'JSONB'],
  Go: ['string', 'float64', 'bool', 'any'],
  'PHP DTO': ['string', 'float', 'bool', 'mixed'],
  'Python Pydantic': ['str', 'float', 'bool', 'Any'],
  'C#': ['string', 'double', 'bool', 'object'],
  Java: ['String', 'Double', 'Boolean', 'Object'],
  Kotlin: ['String', 'Double', 'Boolean', 'Any'],
  Rust: ['String', 'f64', 'bool', 'serde_json::Value'],
  GraphQL: ['String', 'Float', 'Boolean', 'JSON'],
}

const headers: Partial<Record<Target, string>> = {
  Go: 'package model',
  'PHP DTO': '<?php',
  'Python Pydantic': 'from typing import Any\nfrom pydantic import BaseModel, Field',
  'C#': 'using System.Collections.Generic;\nusing System.Text.Json.Serialization;',
  Java: 'import java.util.List;\nimport com.fasterxml.jackson.annotation.JsonProperty;',
  Kotlin: 'import kotlinx.serialization.SerialName\nimport kotlinx.serialization.Serializable',
  Rust: 'use serde::{Deserialize, Serialize};',
  GraphQL: 'scalar JSON',
}

function arrayType(format: Target, inner: string) {
  switch (format) {
    case 'PHP DTO':
      return 'array'
    case 'Go':
      return '[]' + inner
    case 'Python Pydantic':
      return 'list[' + inner + ']'
    case 'Rust':
      return 'Vec<' + inner + '>'
    case 'GraphQL':
      return '[' + inner + ']'
    default:
      return 'List<' + inner + '>'
  }
}

function declaration(format: Target, title: string, lines: string[]) {
  const body = lines.map((line) => '  ' + line)
  const plain = body.join('\n')
  const comma = body.join(',\n')
  switch (format) {
    case 'SQL CREATE TABLE':
      return 'CREATE TABLE "' + title + '" (\n' + comma + '\n);'
    case 'Prisma':
      return 'model ' + title + ' {\n' + plain + '\n}'
    case 'Go':
      return 'type ' + title + ' struct {\n' + plain + '\n}'
    case 'PHP DTO':
      return 'final class ' + title + ' {\n' + plain + '\n}'
    case 'Python Pydantic':
      return 'class ' + title + '(BaseModel):\n' + (plain || '  pass')
    case 'C#':
      return 'public class ' + title + ' {\n' + plain + '\n}'
    case 'Java':
      return 'record ' + title + '(\n' + comma + '\n) {}'
    case 'Kotlin':
      return (
        '@Serializable\n' + (lines.length ? 'data class ' + title + '(\n' + comma + '\n)' : 'class ' + title)
      )
    case 'Rust':
      return '#[derive(Debug, Serialize, Deserialize)]\npub struct ' + title + ' {\n' + comma + '\n}'
    case 'GraphQL':
      return 'type ' + title + ' {\n' + (plain || '  _empty: Boolean') + '\n}'
  }
}

export function nativeModels(shape: Shape, format: Target, name: string) {
  const blocks: string[] = []
  const used = new Set<string>()
  const database = format === 'Prisma' || format === 'SQL CREATE TABLE'
  const scalar = primitives[format]
  function typeFor(node: Shape, hint: string): string {
    const types = node.types.filter((t) => t !== 'null')
    if (types.length !== 1) return scalar[3]
    const kind = types[0]
    if (database && ['array', 'object'].includes(kind)) return scalar[3]
    if (kind === 'object') return model(node, hint)
    if (kind === 'array') return arrayType(format, typeFor(node.items!, hint + 'Item'))
    return scalar[['string', 'number', 'boolean'].indexOf(kind)]
  }
  function model(node: Shape, hint: string) {
    let title = hint
    while (used.has(title)) title += '_'
    used.add(title)
    const names = new Set<string>()
    const lines: string[] = []
    for (const field of node.fields) {
      const key = field.key
      const quoted = JSON.stringify(key)
      let prop = identifier(key)
      if (
        /^(class|public|private|type|val|var|fn|def|from|in|for|return|new|default|enum|package|import|self|match|object|record|interface|struct|static|const|true|false|null|int|double|float|boolean|long|string|void|idKey)$/.test(
          prop,
        )
      )
        prop += '_'
      if (format === 'Go' || format === 'C#') prop = capital(prop)
      while (names.has(prop)) prop += '_'
      names.add(prop)
      const type = typeFor(field.shape, title + capital(prop))
      const nullable = field.optional || field.shape.types.includes('null')
      const q = nullable ? '?' : ''
      switch (format) {
        case 'SQL CREATE TABLE':
          lines.push('"' + key.replaceAll('"', '""') + '" ' + type + (nullable ? '' : ' NOT NULL'))
          break
        case 'Prisma':
          lines.push(prop + ' ' + type + q + (prop === key ? '' : ' @map(' + quoted + ')'))
          break
        case 'PHP DTO':
          lines.push(
            'public ' +
              (type === 'mixed' ? '' : q) +
              type +
              ' $' +
              prop +
              (field.optional ? ' = null' : '') +
              ';',
          )
          break
        case 'Go':
          lines.push(
            prop +
              ' ' +
              (nullable ? '*' : '') +
              type +
              ' ' +
              JSON.stringify('json:' + JSON.stringify(key + (field.optional ? ',omitempty' : ''))),
          )
          break
        case 'Python Pydantic':
          lines.push(
            prop +
              ': ' +
              type +
              (nullable ? ' | None' : '') +
              ' = Field(' +
              (field.optional ? 'default=None, ' : '') +
              'alias=' +
              quoted +
              ')',
          )
          break
        case 'C#':
          lines.push('[JsonPropertyName(' + quoted + ')] public ' + type + q + ' ' + prop + ' { get; set; }')
          break
        case 'Java':
          lines.push('@JsonProperty(' + quoted + ') ' + type + ' ' + prop)
          break
        case 'Kotlin':
          lines.push(
            '@SerialName(' +
              quoted.replaceAll('$', '\\$') +
              ') val ' +
              prop +
              ': ' +
              type +
              q +
              (field.optional ? ' = null' : ''),
          )
          break
        case 'Rust':
          lines.push(
            '#[serde(rename = ' +
              quoted +
              ')] pub ' +
              prop +
              ': ' +
              (nullable ? 'Option<' + type + '>' : type),
          )
          break
        case 'GraphQL':
          lines.push(prop + ': ' + type + (nullable ? '' : '!'))
          break
      }
    }
    if (format === 'Prisma') lines.unshift('idKey Int @id @default(autoincrement())')
    blocks.push(declaration(format, title, lines))
    return title
  }
  const root = shape.items ?? shape
  if (root.types.length === 1 && root.types[0] === 'object') model(root, name)
  else model({ types: ['object'], fields: [{ key: 'value', shape: root, optional: false }] }, name)
  return [headers[format], ...blocks].filter(Boolean).join('\n\n')
}
