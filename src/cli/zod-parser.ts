import type { JsonSchemaObject } from '../shared/cli-utils/tool-loader.ts';

export type CliOptionType =
  | 'string'
  | 'number'
  | 'boolean'
  | 'array'
  | 'enum'
  | 'json';

export interface CliOption {
  /** Property name in the tool input (e.g. `projectId`). */
  readonly propertyName: string;
  /** Commander flag, e.g. `--project-id <value>`. */
  readonly flag: string;
  readonly description?: string;
  readonly defaultValue?: unknown;
  readonly required: boolean;
  readonly type: CliOptionType;
  readonly choices?: string[];
  /** Converts one raw CLI value into the value the tool schema expects. */
  readonly parse?: (value: string) => unknown;
  /** For booleans: flag that sets the property to `false` (`--no-auto-complete`). */
  readonly negatedFlag?: string;
  /**
   * Hidden flag that keeps the property name as written (`--projectId`), the
   * form the CLI accepted before flags became kebab-case.
   */
  readonly legacyFlag?: string;
}

type Schema = Record<string, unknown>;

function isSchema(value: unknown): value is Schema {
  return typeof value === 'object' && value !== null;
}

function asSchema(value: unknown): Schema {
  return isSchema(value) ? value : {};
}

/**
 * Strip `null` from nullable schemas (`type: ['string', 'null']` or
 * `anyOf: [X, { type: 'null' }]`) so the CLI sees the underlying type.
 */
export function unwrapNullable(schema: Schema): Schema {
  const type = schema.type;
  if (Array.isArray(type)) {
    const nonNull = type.filter((t) => t !== 'null');
    if (nonNull.length === 1) {
      return { ...schema, type: nonNull[0] };
    }
  }
  const anyOf = schema.anyOf;
  if (Array.isArray(anyOf)) {
    const nonNull = anyOf.map(asSchema).filter((s) => s.type !== 'null');
    if (nonNull.length === 1) {
      const { anyOf: _ignored, ...rest } = schema;
      return { ...rest, ...nonNull[0] };
    }
  }
  return schema;
}

function parseNumber(value: string): number {
  const parsed = Number(value);
  if (value.trim() === '' || !Number.isFinite(parsed)) {
    throw new Error(`Invalid number: ${value}`);
  }
  return parsed;
}

function parseJson(value: string): unknown {
  try {
    return JSON.parse(value) as unknown;
  } catch {
    throw new Error(`Invalid JSON value: ${value}`);
  }
}

/** Parse JSON when possible, otherwise keep the raw string (for unions). */
function parseLoose(value: string): unknown {
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return value;
  }
}

/** Parse an explicit boolean value (`true`/`false`, `1`/`0`, `yes`/`no`). */
export function parseBoolean(value: string): boolean {
  const normalized = value.trim().toLowerCase();
  if (['true', '1', 'yes', 'on'].includes(normalized)) {
    return true;
  }
  if (['false', '0', 'no', 'off'].includes(normalized)) {
    return false;
  }
  throw new Error(`Invalid boolean: ${value}. Expected true or false.`);
}

function itemParser(items: Schema): ((value: string) => unknown) | undefined {
  const item = unwrapNullable(items);
  if (item.type === 'number' || item.type === 'integer') {
    return parseNumber;
  }
  if (item.type === 'string') {
    return undefined;
  }
  if (item.type === 'boolean') {
    return parseBoolean;
  }
  return parseLoose;
}

/**
 * Convert a camelCase or snake_case property name to a kebab-case flag name
 * (`projectId` -> `project-id`).
 */
export function propertyNameToFlag(propertyName: string): string {
  return propertyName
    .replace(/_/g, '-')
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .toLowerCase();
}

/**
 * Convert one JSON Schema property to a CLI option.
 */
export function schemaPropertyToCliOption(
  propertyName: string,
  rawSchema: unknown,
  requiredProperties: readonly string[] = [],
): CliOption {
  const schema = unwrapNullable(asSchema(rawSchema));
  const option = buildCliOption(propertyName, schema, requiredProperties);
  const flagName = propertyNameToFlag(propertyName);
  const legacyName = propertyName.replace(/_/g, '-');
  if (legacyName === flagName) {
    return option;
  }
  return {
    ...option,
    legacyFlag: option.flag.replace(`--${flagName}`, `--${legacyName}`),
  };
}

function buildCliOption(
  propertyName: string,
  schema: Schema,
  requiredProperties: readonly string[],
): CliOption {
  const flagName = propertyNameToFlag(propertyName);
  const flagBase = `--${flagName}`;
  const base = {
    propertyName,
    description:
      typeof schema.description === 'string' ? schema.description : undefined,
    defaultValue: schema.default,
    required: requiredProperties.includes(propertyName),
  };
  const enumValues = Array.isArray(schema.enum)
    ? schema.enum.filter((v): v is string => typeof v === 'string')
    : [];

  if (schema.type === 'string' && enumValues.length > 0) {
    return {
      ...base,
      flag: `${flagBase} <value>`,
      type: 'enum',
      choices: enumValues,
    };
  }
  if (schema.type === 'string') {
    return { ...base, flag: `${flagBase} <value>`, type: 'string' };
  }
  if (schema.type === 'number' || schema.type === 'integer') {
    return {
      ...base,
      flag: `${flagBase} <number>`,
      type: 'number',
      parse: parseNumber,
    };
  }
  if (schema.type === 'boolean') {
    // `--flag` or `--flag true` sets true, `--flag false` or `--no-flag` sets
    // false, and omitting the flag leaves the property unset.
    return {
      ...base,
      flag: `${flagBase} [boolean]`,
      type: 'boolean',
      parse: parseBoolean,
      negatedFlag: `--no-${flagName}`,
    };
  }
  if (schema.type === 'array') {
    return {
      ...base,
      flag: `${flagBase} <items...>`,
      type: 'array',
      parse: itemParser(asSchema(schema.items)),
    };
  }
  if (schema.type === 'object') {
    return {
      ...base,
      description: `${base.description ?? ''} (JSON object)`.trim(),
      flag: `${flagBase} <json>`,
      type: 'json',
      parse: parseJson,
    };
  }
  // Unions and anything else: accept JSON, fall back to the raw string.
  return {
    ...base,
    flag: `${flagBase} <value>`,
    type: 'json',
    parse: parseLoose,
  };
}

/**
 * Convert a tool's input JSON Schema into CLI options.
 */
export function schemaToCliOptions(schema: JsonSchemaObject): CliOption[] {
  const properties = asSchema(schema.properties);
  const required = Array.isArray(schema.required)
    ? schema.required.filter((r): r is string => typeof r === 'string')
    : [];
  return Object.entries(properties).map(([name, propertySchema]) =>
    schemaPropertyToCliOption(name, propertySchema, required),
  );
}
