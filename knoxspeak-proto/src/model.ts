import * as z from "zod";
import type { Side } from "#/dsl.ts";
import { fmt, wireLine } from "./emit/_emitter";

// #region schema
export type FieldType =
  | { readonly kind: "str"; readonly nonEmpty: boolean }
  | { readonly kind: "username" }
  | { readonly kind: "bool" }
  | { readonly kind: "u32" }
  | { readonly kind: "i32" }
  | {
      readonly kind: "fixed";
      readonly min: number;
      readonly max: number;
      readonly decimals: number;
    }
  | { readonly kind: "enum"; readonly def: EnumDef }
  | { readonly kind: "list"; readonly record: RecordDef };

export type RecordFieldKind = "bool" | "u32" | "i32" | "fixed";
export type RecordField = Field & { readonly type: Extract<FieldType, { kind: RecordFieldKind }> };

export type RecordDef = {
  readonly name: string;
  readonly fields: readonly [RecordField, ...RecordField[]];
};

export type Field = {
  readonly type: FieldType;
  readonly name: string;
  readonly doc?: string | undefined;
};

export type EnumMember = {
  readonly name: string;
  readonly value: string;
};

export type EnumDef = {
  readonly name: string;
  readonly members: readonly [EnumMember, ...EnumMember[]];
  readonly open: boolean;
};

export type RecordValue = Readonly<Record<string, number | boolean>>;
export type Value = string | number | boolean | readonly RecordValue[];
export type Data = Readonly<Record<string, Value>>;

export type TestCase = { readonly name?: string | undefined } & (
  | { readonly kind: "roundtrip"; readonly data: Data }
  | { readonly kind: "parse-ok"; readonly input: string; readonly expected: Data }
  | { readonly kind: "serialize-ok"; readonly input: Data; readonly expected: string }
  | {
      readonly kind: "parse-error";
      readonly input: string;
      readonly ignored?: boolean | undefined;
      readonly reason?: string | undefined;
      readonly fullLine?: boolean | undefined;
    }
);

export type MeshMessage = {
  readonly name: string;
  readonly command: string;
  readonly fields: readonly Field[];
  readonly doc?: string | undefined;
  readonly tests: readonly TestCase[];
};

export type Message = MeshMessage & { readonly from: Side };

export type Mesh = {
  readonly tag: string;
  readonly version: number;
  readonly messages: MeshMessage[];
};

export type UsernameLength = {
  readonly minLength: number;
  readonly maxLength: number;
};

export type Protocol = {
  readonly version: number;
  readonly port: number;
  readonly maxLineBytes: number;
  readonly username: UsernameLength;
  readonly errorCode: EnumDef;
  readonly messages: Message[];
  readonly enums: EnumDef[];
  readonly records: RecordDef[];
  readonly mesh: Mesh;
};

export type SchemaModule = {
  readonly VERSION: number;
  readonly DEFAULT_PORT: number;
  readonly MAX_LINE_BYTES: number;
  readonly USERNAME: UsernameLength;
  readonly MESH_TAG: string;
  readonly MESH_VERSION: number;
  readonly ERROR_CODE: z.ZodType;
  readonly messages: Record<string, z.ZodType>;
  readonly mesh: Record<string, z.ZodType>;
};
// #endregion

// #region errors
class SchemaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SchemaError";
  }

  static fail(where: string, what: string): never {
    throw new SchemaError(`schema.ts: ${where}: ${what}`);
  }
}

export const isSchemaError = (e: unknown): e is SchemaError => e instanceof SchemaError;
export const schemaError = (where: string, what: string): never => SchemaError.fail(where, what);
// #endregion

// #region names
const reserved = new Set([
  "and",
  "as",
  "assert",
  "async",
  "await",
  "auto",
  "bool",
  "boolean",
  "break",
  "byte",
  "case",
  "catch",
  "char",
  "class",
  "const",
  "continue",
  "def",
  "default",
  "del",
  "delete",
  "do",
  "double",
  "elif",
  "else",
  "enum",
  "except",
  "explicit",
  "extends",
  "extern",
  "false",
  "final",
  "finally",
  "float",
  "for",
  "friend",
  "from",
  "global",
  "goto",
  "if",
  "implements",
  "import",
  "in",
  "inline",
  "int",
  "interface",
  "is",
  "lambda",
  "long",
  "namespace",
  "native",
  "new",
  "nonlocal",
  "not",
  "null",
  "operator",
  "or",
  "package",
  "pass",
  "private",
  "protected",
  "public",
  "raise",
  "record",
  "register",
  "return",
  "short",
  "signed",
  "sizeof",
  "static",
  "struct",
  "super",
  "switch",
  "synchronized",
  "template",
  "this",
  "throw",
  "throws",
  "transient",
  "true",
  "try",
  "typedef",
  "typename",
  "union",
  "unsigned",
  "using",
  "var",
  "virtual",
  "void",
  "volatile",
  "while",
  "with",
  "yield",
  "fields",
  "line",
  "out",
  "sb",
  "cmd",
  "e",
  "f",
  "m",
  "v",
]);

const frozenCommands = new Set(["HELLO", "ERR"]);
const frozenNames = new Set([
  "Hello",
  "Message",
  "PluginError",
  "ParseError",
  "Parsed",
  "GameMessage",
  "PluginMessage",
]);

const PASCAL_RX = /^[A-Z][A-Za-z0-9]*$/;
const CAMEL_RX = /^[a-z][A-Za-z0-9]*$/;
const COMMAND_RX = /^[A-Z][A-Z0-9]*$/;
const MESH_TAG_RX = /^[A-Z][A-Z0-9_]*$/;
const TOKEN_RX = /^[!-~]+$/; // printable ascii without spaces

const enumMemberName = (where: string, name: string): string => {
  if (!PASCAL_RX.test(name)) {
    SchemaError.fail(where, `enum member name ${JSON.stringify(name)} must be PascalCase`);
  }

  return name;
};
// #endregion

// #region fields
type Defs = {
  readonly enums: Map<string, EnumDef>;
  readonly records: Map<string, { readonly schema: z.ZodType; readonly def: RecordDef }>;
};

const metaOf = (schema: z.ZodType): Record<string, unknown> => schema.meta() ?? {};
const docOf = (schema: z.ZodType): string | undefined => {
  const d = metaOf(schema).description ?? schema.description;
  return typeof d === "string" && d.length > 0 ? d : undefined;
};

const recordKinds: ReadonlySet<string> = new Set<RecordFieldKind>(["bool", "u32", "i32", "fixed"]);

type ReadField = (where: string, schema: z.ZodType, defaultEnumName: string) => FieldType;

const recordDef = (
  where: string,
  schema: z.ZodType,
  defs: Defs,
  readField: ReadField,
): RecordDef => {
  const name = metaOf(schema).name;
  if (
    !(schema instanceof z.ZodObject) ||
    metaOf(schema).record !== true ||
    typeof name !== "string"
  ) {
    SchemaError.fail(where, "list items must be record()s");
  }

  if (!PASCAL_RX.test(name)) SchemaError.fail(where, `record name ${name} must be PascalCase`);
  const existing = defs.records.get(name);
  if (existing !== undefined) {
    if (existing.schema !== schema) SchemaError.fail(where, `two records are named ${name}`);
    return existing.def;
  }

  const fields: RecordField[] = [];
  for (const [fieldName, fieldSchema] of Object.entries(
    schema.shape as Record<string, z.ZodType>,
  )) {
    const at = `${name}.${fieldName}`;
    if (!CAMEL_RX.test(fieldName)) SchemaError.fail(at, "field names must be camelCase");
    if (reserved.has(fieldName)) SchemaError.fail(at, "reserved field name");
    const type = readField(at, fieldSchema, name + fmt.upperFirst(fieldName));
    if (!recordKinds.has(type.kind)) {
      SchemaError.fail(at, "record fields can only be booleans, integers and fixed()");
    }

    // oxlint-disable-next-line typescript/no-unsafe-type-assertion
    fields.push({ name: fieldName, doc: docOf(fieldSchema), type } as RecordField);
  }

  const [first, ...rest] = fields;
  if (first === undefined) SchemaError.fail(where, `record ${name} has no fields`);
  const def: RecordDef = { name, fields: [first, ...rest] };
  defs.records.set(name, { schema, def });
  return def;
};

const fieldType = (
  where: string,
  schema: z.ZodType,
  defaultEnumName: string,
  defs: Defs,
): FieldType => {
  const { enums } = defs;
  if (schema instanceof z.ZodString && metaOf(schema).username === true) {
    if (schema.minLength !== null || schema.maxLength !== null) {
      SchemaError.fail(where, "username() takes its length from USERNAME");
    }

    return { kind: "username" };
  }

  if (schema instanceof z.ZodString) {
    if (schema.format !== null) {
      SchemaError.fail(where, `string formats are not supported (${schema.format})`);
    }

    if (schema.maxLength !== null) {
      SchemaError.fail(where, "string max length is not supported");
    }

    if (schema.minLength !== null && schema.minLength !== 1) {
      SchemaError.fail(where, "only .min(1) (non-empty) is supported on strings");
    }

    return { kind: "str", nonEmpty: schema.minLength === 1 };
  }

  if (schema instanceof z.ZodBoolean) return { kind: "bool" };

  if (schema instanceof z.ZodNumber) {
    if (schema.format === "uint32") return { kind: "u32" };
    if (schema.format === "int32") return { kind: "i32" };
    if (schema.format !== null) {
      SchemaError.fail(where, `only z.uint32() and z.int32() are supported, not ${schema.format}`);
    }

    const decimals = metaOf(schema).decimals;
    const min = schema.minValue;
    const max = schema.maxValue;
    if (typeof decimals !== "number") {
      SchemaError.fail(where, "decimal numbers must be fixed({ min, max, decimals })");
    }

    if (!Number.isInteger(decimals) || decimals < 1 || decimals > 6) {
      SchemaError.fail(where, "decimals must be 1..6");
    }

    if (
      min === null ||
      max === null ||
      !Number.isFinite(min) ||
      !Number.isFinite(max) ||
      !(min < max)
    ) {
      SchemaError.fail(where, "fixed() needs finite min < max");
    }

    return { kind: "fixed", min, max, decimals };
  }

  if (schema instanceof z.ZodEnum) {
    const metaName = metaOf(schema).name;
    const name = typeof metaName === "string" ? metaName : defaultEnumName;
    if (!PASCAL_RX.test(name)) {
      SchemaError.fail(where, `enum name ${name} must be PascalCase`);
    }

    const members: EnumMember[] = Object.entries(schema.enum as Record<string, unknown>).map(
      ([k, v]) => {
        if (typeof v !== "string" || !TOKEN_RX.test(v)) {
          SchemaError.fail(
            where,
            `enum value ${JSON.stringify(v)} must be printable ascii without spaces`,
          );
        }

        return { name: enumMemberName(where, k), value: v };
      },
    );

    const [first, ...rest] = members;
    if (first === undefined) SchemaError.fail(where, "empty enum");
    if (new Set(members.map((m) => m.value)).size !== members.length) {
      SchemaError.fail(where, "duplicate enum values");
    }

    const open = metaOf(schema).open ?? false;
    if (typeof open !== "boolean") SchemaError.fail(where, "enum open must be a boolean");

    const def: EnumDef = { name, members: [first, ...rest], open };
    const existing = enums.get(name);
    if (existing !== undefined && JSON.stringify(existing) !== JSON.stringify(def)) {
      SchemaError.fail(where, `enum ${name} is defined twice with different members`);
    }

    enums.set(name, existing ?? def);
    return { kind: "enum", def: existing ?? def };
  }
  if (schema instanceof z.ZodArray) {
    const item: unknown = schema.element;
    if (!(item instanceof z.ZodType)) SchemaError.fail(where, "list items must be record()s");
    const readField: ReadField = (at, s, enumName) => fieldType(at, s, enumName, defs);
    return { kind: "list", record: recordDef(where, item, defs, readField) };
  }

  if (
    schema instanceof z.ZodOptional ||
    schema instanceof z.ZodNullable ||
    schema instanceof z.ZodDefault
  ) {
    SchemaError.fail(where, "optional fields are not supported");
  }

  return SchemaError.fail(where, `unsupported zod type: ${schema.def.type}`);
};
// #endregion

// #region tests
const TEST_KINDS: ReadonlySet<string> = new Set<TestCase["kind"]>([
  "roundtrip",
  "parse-ok",
  "serialize-ok",
  "parse-error",
]);

const testData = (where: string, schema: z.ZodType, data: unknown): Data => {
  const result = schema.safeParse(data);
  if (!result.success) SchemaError.fail(where, z.prettifyError(result.error));
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  return result.data as Data;
};

const exactAt = (decimals: number, v: number): boolean => Number(v.toFixed(decimals)) === v;

const checkRoundtrip = (where: string, fields: readonly Field[], data: Data): void => {
  const check = (at: string, type: FieldType, v: Value | undefined): void => {
    if (type.kind === "str" && typeof v === "string" && /[\t\r\n]/.test(v)) {
      SchemaError.fail(at, "tabs and newlines don't survive a roundtrip");
    }

    if (type.kind === "fixed" && typeof v === "number" && !exactAt(type.decimals, v)) {
      SchemaError.fail(at, `${v} has more than ${type.decimals} decimals`);
    }

    if (type.kind === "list" && typeof v === "object") {
      for (const [i, item] of v.entries()) {
        for (const f of type.record.fields) check(`${at}[${i}].${f.name}`, f.type, item[f.name]);
      }
    }
  };

  for (const f of fields) check(`${where}.${f.name}`, f.type, data[f.name]);
};

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

const readTests = (
  name: string,
  command: string,
  schema: z.ZodType,
  fields: readonly Field[],
  raw: unknown,
  mesh: boolean,
): TestCase[] => {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) SchemaError.fail(name, "tests must be an array");

  const out: TestCase[] = [];
  const titles = new Set<string>();
  for (const [i, t] of (raw as unknown[]).entries()) {
    if (!isObject(t)) SchemaError.fail(name, "tests must be objects");
    const test = t;
    const testName = test.name;
    if (testName !== undefined && (typeof testName !== "string" || testName === "")) {
      SchemaError.fail(`${name} tests[${i}]`, "name must be a non-empty string");
    }

    const where = `${name} tests[${i}]${testName === undefined ? "" : ` ${JSON.stringify(testName)}`}`;
    const kind = test.kind;
    if (typeof kind !== "string" || !TEST_KINDS.has(kind)) {
      SchemaError.fail(where, `kind must be one of ${[...TEST_KINDS].join(", ")}`);
    }

    const title = testName === undefined ? kind : `${kind}: ${testName}`;
    if (titles.has(title)) {
      SchemaError.fail(
        where,
        testName === undefined
          ? `more than one unnamed ${kind} test: name them`
          : `two ${kind} tests are named ${JSON.stringify(testName)}`,
      );
    }

    titles.add(title);

    const line = (key: string): string => {
      const v = test[key];
      if (typeof v !== "string") SchemaError.fail(where, `${key} must be a string`);
      if (v.endsWith("\n")) SchemaError.fail(where, `${key} must not end with a newline`);
      return v;
    };

    switch (kind) {
      case "roundtrip": {
        const data = testData(`${where}.data`, schema, test.data);
        checkRoundtrip(where, fields, data);
        if (test.wire !== undefined) {
          const actual = wireLine({ command, fields }, data);
          if (line("wire") !== actual) {
            SchemaError.fail(
              where,
              `wire is ${JSON.stringify(test.wire)} but data encodes to ${JSON.stringify(actual)}`,
            );
          }
        }

        out.push({ name: testName, kind, data });
        break;
      }

      case "parse-ok":
        out.push({
          name: testName,
          kind,
          input: line("input"),
          expected: testData(`${where}.expected`, schema, test.expected),
        });
        break;

      case "serialize-ok":
        out.push({
          name: testName,
          kind,
          input: testData(`${where}.input`, schema, test.input),
          expected: line("expected"),
        });
        break;

      case "parse-error": {
        const { ignored, reason, fullLine } = test;
        if (ignored !== undefined && typeof ignored !== "boolean") {
          SchemaError.fail(where, "ignored must be a boolean");
        }

        if (reason !== undefined && typeof reason !== "string") {
          SchemaError.fail(where, "reason must be a string");
        }

        if (fullLine !== undefined && typeof fullLine !== "boolean") {
          SchemaError.fail(where, "fullLine must be a boolean");
        }

        if (fullLine === true && !mesh) SchemaError.fail(where, "fullLine is for mesh messages");
        out.push({ name: testName, kind, input: line("input"), ignored, reason, fullLine });
        break;
      }
    }
  }

  return out;
};
// #endregion

export const buildModel = (schema: SchemaModule): Protocol => {
  if (!Number.isInteger(schema.VERSION) || schema.VERSION < 1) {
    SchemaError.fail("VERSION", "must be a positive integer");
  }

  if (
    !Number.isInteger(schema.DEFAULT_PORT) ||
    schema.DEFAULT_PORT < 1 ||
    schema.DEFAULT_PORT > 65_535
  ) {
    SchemaError.fail("DEFAULT_PORT", "must be a TCP port");
  }

  if (!Number.isInteger(schema.MAX_LINE_BYTES) || schema.MAX_LINE_BYTES < 64) {
    SchemaError.fail("MAX_LINE_BYTES", "too small");
  }

  const { minLength, maxLength } = schema.USERNAME;
  if (
    !Number.isInteger(minLength) ||
    !Number.isInteger(maxLength) ||
    minLength < 1 ||
    minLength > maxLength
  ) {
    SchemaError.fail("USERNAME", "needs integer 1 <= minLength <= maxLength");
  }

  const enums = new Map<string, EnumDef>();
  const defs: Defs = { enums, records: new Map() };
  const readMessages = <T>(
    group: Record<string, z.ZodType>,
    mesh: boolean,
    finish: (m: MeshMessage, meta: Record<string, unknown>) => T,
  ): T[] => {
    const out: T[] = [];
    const cmds = new Set<string>();
    for (const [name, msgSchema] of Object.entries(group)) {
      const meta = metaOf(msgSchema);
      const cmd = meta.command;

      if (
        !(msgSchema instanceof z.ZodObject) ||
        typeof cmd !== "string" ||
        (meta.mesh === true) !== mesh
      ) {
        SchemaError.fail(
          name,
          `define ${mesh ? "mesh " : ""}messages with message(${mesh ? `{ from: "mesh" }` : ""})`,
        );
      }

      if (!PASCAL_RX.test(name)) {
        SchemaError.fail(name, "message names must be PascalCase");
      }

      if (frozenNames.has(name) || reserved.has(name.toLowerCase())) {
        SchemaError.fail(name, "reserved message name");
      }

      if (!COMMAND_RX.test(cmd)) {
        SchemaError.fail(name, `command ${cmd} must be upper case letters and digits`);
      }

      if (!mesh && frozenCommands.has(cmd)) {
        SchemaError.fail(name, `${cmd} is manually defined`);
      }

      if (cmds.has(cmd)) SchemaError.fail(name, `duplicate command: ${cmd}`);
      cmds.add(cmd);

      const fields: Field[] = [];
      for (const [fieldName, fieldSchema] of Object.entries(
        msgSchema.shape as Record<string, z.ZodType>,
      )) {
        const where = `${name}.${fieldName}`;
        if (!CAMEL_RX.test(fieldName)) SchemaError.fail(where, "field names must be camelCase");
        if (reserved.has(fieldName)) SchemaError.fail(where, "reserved field name");
        const enumName = name + fmt.upperFirst(fieldName);

        fields.push({
          name: fieldName,
          doc: docOf(fieldSchema),
          type: fieldType(where, fieldSchema, enumName, defs),
        });
      }

      const tests = readTests(name, cmd, msgSchema, fields, meta.tests, mesh);
      out.push(finish({ name, command: cmd, doc: docOf(msgSchema), fields, tests }, meta));
    }

    return out;
  };

  const messages: Message[] = readMessages(schema.messages, false, (m, { from }) => {
    if (from !== "game" && from !== "plugin") {
      SchemaError.fail(m.name, `from must be "game" or "plugin"`);
    }

    return { ...m, from };
  });

  if (!MESH_TAG_RX.test(schema.MESH_TAG)) {
    SchemaError.fail("MESH_TAG", "must be upper case letters, digits and underscores");
  }

  if (!Number.isInteger(schema.MESH_VERSION) || schema.MESH_VERSION < 1) {
    SchemaError.fail("MESH_VERSION", "must be a positive integer");
  }

  const mesh: MeshMessage[] = readMessages(schema.mesh, true, (m) => m);

  const errorCode = fieldType("ERROR_CODE", schema.ERROR_CODE, "ErrorCode", defs);
  if (errorCode.kind !== "enum" || !errorCode.def.open) {
    SchemaError.fail("ERROR_CODE", "must be an openEnum()");
  }

  const typeNames = [...enums.keys(), ...defs.records.keys(), ...messages.map((m) => m.name)];
  for (const n of new Set(typeNames)) {
    if (typeNames.filter((it) => it === n).length > 1) {
      SchemaError.fail(n, "two of the messages, enums and records share this name");
    }

    if (frozenNames.has(n)) SchemaError.fail(n, "reserved type name");
  }

  for (const m of mesh) {
    if (enums.has(m.name) || defs.records.has(m.name)) {
      SchemaError.fail(m.name, "a mesh message shares its name with an enum or record");
    }
  }

  return {
    version: schema.VERSION,
    port: schema.DEFAULT_PORT,
    maxLineBytes: schema.MAX_LINE_BYTES,
    username: { minLength, maxLength },
    errorCode: errorCode.def,
    messages,
    enums: [...enums.values()],
    records: [...defs.records.values()].map((r) => r.def),
    mesh: { tag: schema.MESH_TAG, version: schema.MESH_VERSION, messages: mesh },
  };
};
