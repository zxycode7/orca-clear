const MAX_VALIDATION_ERRORS = 20

type JsonSchemaObject = Record<string, unknown>

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function matchesJsonType(value: unknown, expected: string): boolean {
  switch (expected) {
    case 'null':
      return value === null
    case 'boolean':
      return typeof value === 'boolean'
    case 'string':
      return typeof value === 'string'
    case 'number':
      return typeof value === 'number' && Number.isFinite(value)
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value)
    case 'array':
      return Array.isArray(value)
    case 'object':
      return isPlainObject(value)
    default:
      return true
  }
}

function validateNode(
  value: unknown,
  schema: JsonSchemaObject,
  path: string,
  errors: string[]
): void {
  if (errors.length >= MAX_VALIDATION_ERRORS) {
    return
  }

  if (schema.type !== undefined) {
    const allowed = Array.isArray(schema.type)
      ? schema.type.filter((entry): entry is string => typeof entry === 'string')
      : typeof schema.type === 'string'
        ? [schema.type]
        : []
    if (allowed.length > 0 && !allowed.some((expected) => matchesJsonType(value, expected))) {
      const actual = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value
      errors.push(`${path}: expected ${allowed.join(' | ')}, got ${actual}`)
      return
    }
  }

  if ('const' in schema && JSON.stringify(value) !== JSON.stringify(schema.const)) {
    errors.push(`${path}: must equal ${JSON.stringify(schema.const)}`)
  }

  if (Array.isArray(schema.enum)) {
    const serialized = JSON.stringify(value)
    if (!schema.enum.some((option) => JSON.stringify(option) === serialized)) {
      errors.push(`${path}: must be one of ${JSON.stringify(schema.enum)}`)
    }
  }

  if (typeof value === 'string') {
    if (typeof schema.minLength === 'number' && value.length < schema.minLength) {
      errors.push(`${path}: length ${value.length} is less than minLength ${schema.minLength}`)
    }
    if (typeof schema.maxLength === 'number' && value.length > schema.maxLength) {
      errors.push(`${path}: length ${value.length} exceeds maxLength ${schema.maxLength}`)
    }
    if (typeof schema.pattern === 'string') {
      try {
        if (!new RegExp(schema.pattern, 'u').test(value)) {
          errors.push(`${path}: does not match pattern ${schema.pattern}`)
        }
      } catch {
        errors.push(`${path}: schema contains invalid regex pattern`)
      }
    }
  }

  if (typeof value === 'number') {
    if (typeof schema.minimum === 'number' && value < schema.minimum) {
      errors.push(`${path}: ${value} is less than minimum ${schema.minimum}`)
    }
    if (typeof schema.maximum === 'number' && value > schema.maximum) {
      errors.push(`${path}: ${value} exceeds maximum ${schema.maximum}`)
    }
  }

  if (Array.isArray(value)) {
    if (typeof schema.minItems === 'number' && value.length < schema.minItems) {
      errors.push(`${path}: item count ${value.length} is less than minItems ${schema.minItems}`)
    }
    if (typeof schema.maxItems === 'number' && value.length > schema.maxItems) {
      errors.push(`${path}: item count ${value.length} exceeds maxItems ${schema.maxItems}`)
    }
    if (isPlainObject(schema.items)) {
      for (let i = 0; i < value.length && errors.length < MAX_VALIDATION_ERRORS; i++) {
        validateNode(value[i], schema.items, `${path}[${i}]`, errors)
      }
    }
  }

  if (isPlainObject(value)) {
    if (Array.isArray(schema.required)) {
      for (const key of schema.required) {
        if (typeof key === 'string' && !Object.hasOwn(value, key)) {
          errors.push(`${path}: missing required property "${key}"`)
        }
      }
    }
    const properties = isPlainObject(schema.properties) ? schema.properties : undefined
    if (properties) {
      for (const [key, propSchema] of Object.entries(properties)) {
        if (Object.hasOwn(value, key) && isPlainObject(propSchema)) {
          validateNode(value[key], propSchema, `${path}.${key}`, errors)
        }
      }
    }
    if (schema.additionalProperties === false && properties) {
      for (const key of Object.keys(value)) {
        if (!Object.hasOwn(properties, key)) {
          errors.push(`${path}: unexpected property "${key}"`)
        }
      }
    }
  }

  if (Array.isArray(schema.anyOf)) {
    const matched = schema.anyOf.some((branch) => {
      if (!isPlainObject(branch)) {
        return false
      }
      const subErrors: string[] = []
      validateNode(value, branch, path, subErrors)
      return subErrors.length === 0
    })
    if (!matched) {
      errors.push(`${path}: did not match any schema in anyOf`)
    }
  }
}

export function validateJsonAgainstSchema(value: unknown, schema: unknown): string[] {
  if (!isPlainObject(schema)) {
    return ['$: schema root must be a JSON object']
  }
  const errors: string[] = []
  validateNode(value, schema, '$', errors)
  return errors
}
