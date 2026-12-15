import type { Side } from "#/dsl.ts";
import type {
  Data,
  EnumDef,
  Field,
  FieldType,
  MeshMessage,
  Protocol,
  RecordDef,
  RecordValue,
  Value,
} from "#/model.ts";

export type Options = {
  readonly protocol: Protocol;
  readonly role: Side;
  readonly out: string;
  readonly banner: string[];
};

export type RawArgs = { readonly _: string[] } & Record<
  string,
  string | boolean | (string | boolean)[]
>;

type Args = Record<string, string | boolean>;
export type Emitter<T extends Args = Args> = {
  readonly parseArgs: (args: RawArgs) => T | false;
  readonly emit: (options: Options, args: T, emit: Map<string, string>) => void;
  readonly emitTests?: (options: Options, args: T, emit: Map<string, string>) => void;
};

export const defineEmitter = <A extends Record<string, string | boolean>, T extends Emitter<A>>(
  emitter: T,
): T => emitter;

// #region utils
export type Line = string | null | undefined | false | Line[];
export const lines = (...l: Line[]): string => {
  const out: string[] = [];
  const walk = (items: Line[]) => {
    for (const l of items) {
      if (Array.isArray(l)) walk(l);
      else if (typeof l === "string") out.push(l);
    }
  };

  walk(l);
  return out.join("\n");
};

export const fmt = {
  upperFirst: (s: string) => s.charAt(0).toUpperCase() + s.slice(1),
  lowerFirst: (s: string) => s.charAt(0).toLowerCase() + s.slice(1),
  snake: (s: string) => s.replaceAll(/[A-Z]/g, (c, i) => (i > 0 ? "_" : "") + c.toLowerCase()),
  upperSnake: (s: string) => fmt.snake(s).toUpperCase(),
  wire: (m: MeshMessage): string => [m.command, ...m.fields.map((f) => `<${f.name}>`)].join(" "),
} as const;

export const scaleOf = (decimals: number): number => 10 ** decimals;

export type Uses = {
  readonly kinds: ReadonlySet<FieldType["kind"]>;
  readonly enums: readonly EnumDef[];
  readonly records: readonly RecordDef[];
};

export const usesOf = (messages: readonly MeshMessage[]): Uses => {
  const types = messages.flatMap((m) => m.fields.map((f) => f.type));
  const records = new Map<string, RecordDef>();
  for (const t of types) {
    if (t.kind === "list") records.set(t.record.name, t.record);
  }

  types.push(...[...records.values()].flatMap((r) => r.fields.map((f) => f.type)));
  const enums = new Map<string, EnumDef>();
  for (const t of types) {
    if (t.kind === "enum") enums.set(t.def.name, t.def);
  }

  return {
    kinds: new Set(types.map((t) => t.kind)),
    enums: [...enums.values()],
    records: [...records.values()],
  };
};

export const LIST_SEPARATOR = ";";
export const ITEM_SEPARATOR = ":";
export const itemShape = (r: RecordDef): string => r.fields.map((f) => f.name).join(ITEM_SEPARATOR);

export const documentation = (m: MeshMessage, indent: string, comment = "//"): string[] => {
  const out = [`${indent}${comment} ${fmt.wire(m)}${m.doc === undefined ? "" : `: ${m.doc}`}`];
  const docs: [name: string, doc: string][] = [];
  for (const f of m.fields) {
    const range =
      f.type.kind === "fixed"
        ? `[${f.type.min},${f.type.max}]`
        : f.type.kind === "u32"
          ? "unsigned"
          : f.type.kind === "list"
            ? `${itemShape(f.type.record)}${LIST_SEPARATOR}... (${f.type.record.name})`
            : null;

    const doc = [range, f.doc]
      .filter((s) => s !== null && s !== undefined)
      .join(range === "unsigned" ? ", " : " ");

    if (doc !== "") docs.push([f.name, doc]);
  }

  const width = Math.max(0, ...docs.map(([name]) => name.length));
  for (const [name, doc] of docs) {
    out.push(`${indent}${comment}   ${name.padEnd(width)} - ${doc}`);
  }

  return out;
};
// #endregion

// #region tests
export const asString = (v: Value | undefined): string => (typeof v === "string" ? v : "");
export const asNumber = (v: Value | undefined): number => (typeof v === "number" ? v : 0);
export const asList = (v: Value | undefined): readonly RecordValue[] =>
  typeof v === "object" ? v : [];

export const escapeString = (s: string): string => {
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const c = s.charAt(i);
    const code = s.codePointAt(i) ?? 0;
    if (c === "\\" || c === '"') out += "\\" + c;
    else if (c === "\t") out += "\\t";
    else if (c === "\n") out += "\\n";
    else if (c === "\r") out += "\\r";
    else if (code < 0x20 || code === 0x7f) out += "\\" + code.toString(8).padStart(3, "0");
    else out += c;
  }

  return out;
};

const wireValue = (t: FieldType, v: Value | undefined): string => {
  switch (t.kind) {
    case "str":
    case "username":
      return asString(v).replaceAll(/[\t\r\n]/g, " ");
    case "bool":
      return v === true ? "1" : "0";
    case "u32":
    case "i32":
      return String(asNumber(v));
    case "enum":
      return asString(v);
    case "fixed": {
      const n = Math.min(Math.max(asNumber(v), t.min), t.max);
      const scaled = Math.round(Math.fround(n) * scaleOf(t.decimals));
      const digits = String(Math.abs(scaled)).padStart(t.decimals + 1, "0");
      const int = digits.slice(0, -t.decimals);
      return `${scaled < 0 ? "-" : ""}${int}.${digits.slice(-t.decimals)}`;
    }
    case "list":
      return asList(v)
        .map((item) =>
          t.record.fields.map((f) => wireValue(f.type, item[f.name])).join(ITEM_SEPARATOR),
        )
        .join(LIST_SEPARATOR);
  }
};

export const wireLine = (m: Pick<MeshMessage, "command" | "fields">, data: Data): string =>
  [m.command, ...m.fields.map((f) => wireValue(f.type, data[f.name]))].join("\t");

// title: the kind, then ": <name>" for named tests; model.ts keeps it unique per message
export type Check = { readonly title: string; readonly line: string } & (
  | { readonly kind: "encode" | "parse"; readonly data: Data }
  | {
      readonly kind: "reject";
      readonly ignored?: boolean | undefined;
      readonly reason?: string | undefined;
      readonly fullLine?: boolean | undefined;
    }
);

export const checksOf = (
  m: MeshMessage,
  side: { readonly encodes: boolean; readonly parses: boolean },
): Check[] => {
  const out: Check[] = [];
  for (const t of m.tests) {
    const title = (label: string): string => (t.name === undefined ? label : `${label}: ${t.name}`);
    switch (t.kind) {
      case "roundtrip": {
        const line = wireLine(m, t.data);
        const { data } = t;
        if (side.encodes)
          out.push({ kind: "encode", title: title("roundtrip encode"), data, line });
        if (side.parses) out.push({ kind: "parse", title: title("roundtrip parse"), line, data });
        break;
      }
      case "serialize-ok":
        if (side.encodes) {
          out.push({ kind: "encode", title: title(t.kind), data: t.input, line: t.expected });
        }
        break;
      case "parse-ok":
        if (side.parses) {
          out.push({ kind: "parse", title: title(t.kind), line: t.input, data: t.expected });
        }
        break;
      case "parse-error":
        if (side.parses) {
          const { ignored, reason, fullLine, input: line } = t;
          out.push({ kind: "reject", title: title(t.kind), line, ignored, reason, fullLine });
        }
        break;
    }
  }

  return out;
};

export const enumMember = (t: Extract<FieldType, { kind: "enum" }>, v: Value | undefined) => {
  const member = t.def.members.find((it) => it.value === v);
  if (member === undefined) throw new Error(`${asString(v)} is not a ${t.def.name}`);
  return member;
};

export const fieldValues = (
  fields: readonly Field[],
  data: Data,
  literal: (t: FieldType, v: Value | undefined) => string,
): string[] => fields.map((f) => literal(f.type, data[f.name]));

export const testId = (s: string): string => {
  const words = s.split(/[^A-Za-z0-9]+/).filter((w) => w !== "");
  return words.map((w, i) => (i === 0 ? fmt.lowerFirst(w) : fmt.upperFirst(w))).join("");
};
// #endregion
