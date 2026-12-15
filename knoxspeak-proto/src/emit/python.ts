import { otherSide } from "#/dsl.ts";
import type { Field, FieldType, Message, RecordDef } from "#/model.ts";
import {
  ITEM_SEPARATOR,
  LIST_SEPARATOR,
  defineEmitter,
  documentation,
  fmt,
  itemShape,
  lines,
  scaleOf,
  usesOf,
} from "./_emitter.ts";
import type { Line } from "./_emitter.ts";

// #region types
const pyType = (t: FieldType): string => {
  switch (t.kind) {
    case "str":
    case "username":
      return "str";
    case "bool":
      return "bool";
    case "u32":
    case "i32":
      return "int";
    case "fixed":
      return "float";
    case "enum":
      return t.def.name;
    case "list":
      return `list[${t.record.name}]`;
  }
};

const params = (m: Message): string =>
  m.fields
    .map((f) => `${fmt.snake(f.name)}: ${pyType(f.type)}${f.type.kind === "enum" ? " | str" : ""}`)
    .join(", ");
// #endregion

// #region encode
const encodeExpression = (f: Field, v = fmt.snake(f.name)): string => {
  const t = f.type;
  switch (t.kind) {
    case "str":
    case "username":
      return `_str(${v})`;
    case "bool":
      return `_bool(${v})`;
    case "u32":
      return `_int(${v}, 0, 0xFFFFFFFF)`;
    case "i32":
      return `_int(${v}, -0x80000000, 0x7FFFFFFF)`;
    case "fixed":
      return `_fixed(${v}, ${String(t.min)}, ${String(t.max)}, ${scaleOf(t.decimals)})`;
    case "enum":
      return `${t.def.name}(${v}).value`;
    case "list":
      return `_list(${v}, _encode_${fmt.snake(t.record.name)})`;
  }
};

const recordWriter = (r: RecordDef): string[] => [
  `def _encode_${fmt.snake(r.name)}(v: ${r.name}) -> str:`,
  `    return "${ITEM_SEPARATOR}".join((${r.fields.map((f) => encodeExpression(f, `v.${fmt.snake(f.name)}`)).join(", ")}))`,
];
// #endregion

// #region decode
const readExpression = (f: Field, src: string): string => {
  const t = f.type;
  const name = `"${f.name}"`;
  switch (t.kind) {
    case "str":
      return `_read_str(${src}, ${name}, ${t.nonEmpty ? "True" : "False"})`;
    case "username":
      return `_read_username(${src}, ${name})`;
    case "bool":
      return `_read_bool(${src}, ${name})`;
    case "u32":
      return `_read_int(${src}, ${name}, 0, 0xFFFFFFFF)`;
    case "i32":
      return `_read_int(${src}, ${name}, -0x80000000, 0x7FFFFFFF)`;
    case "fixed":
      return `_read_fixed(${src}, ${name}, ${String(t.min)}, ${String(t.max)})`;
    case "enum":
      return `_read_enum(${t.def.name}, ${src}, ${name}, ${t.def.open ? "True" : "False"})`;
    case "list":
      return `_read_list(${src}, ${name}, "${itemShape(t.record)}", ${t.record.fields.length}, _${fmt.snake(t.record.name)}_of)`;
  }
};

const recordReader = (r: RecordDef): string[] => [
  `def _${fmt.snake(r.name)}_of(p: list[str]) -> ${r.name}:`,
  `    return ${r.name}(${r.fields.map((f, i) => readExpression(f, `p[${i}]`)).join(", ")})`,
];
// #endregion

// #region layout
const defs = (...blocks: (string[] | false)[]): Line[] =>
  blocks.filter((b) => b !== false).flatMap((b, i) => (i === 0 ? b : ["", ""].concat(b)));

const region = (label: string, ...l: Line[]): string =>
  lines(`# region ${label}`, ...l, "# endregion");
// #endregion

type Args = Record<string, never>;
export const emitPython = defineEmitter({
  parseArgs: (): Args => ({}),

  emit: ({ protocol: p, role, banner }, _args, files) => {
    const from = otherSide(role);
    const received = p.messages.filter((m) => m.from === from);
    const sent = p.messages.filter((m) => m.from === role);
    const union = `${fmt.upperFirst(from)}Message`;
    const readUses = usesOf(received);
    const writeUses = usesOf(sent);
    const reads = readUses.kinds;
    const writes = writeUses.kinds;
    const { minLength, maxLength } = p.username;

    const content = lines(
      banner.map((it) => "# " + it),
      "from __future__ import annotations",
      "",
      "import enum",
      writes.has("fixed") && "import math",
      "import re",
      (readUses.records.length > 0 || writeUses.records.length > 0) &&
        "from collections.abc import Callable",
      "from dataclasses import dataclass",
      "",
      `VERSION = ${p.version}`,
      `DEFAULT_PORT = ${p.port}`,
      `MAX_LINE_BYTES = ${p.maxLineBytes}`,
      "",
      `MIN_USERNAME = ${minLength}`,
      `MAX_USERNAME = ${maxLength}`,
      "",
      p.enums.flatMap((e) => [
        "",
        `class ${e.name}(enum.StrEnum):`,
        ...e.members.map((m) => `    ${fmt.upperSnake(m.name)} = "${m.value}"`),
        "",
      ]),
      p.records.flatMap((rec) => [
        "",
        `# ${itemShape(rec)}, joined by '${LIST_SEPARATOR}' in lists`,
        "@dataclass(frozen=True, slots=True)",
        `class ${rec.name}:`,
        ...rec.fields.map((f) => `    ${fmt.snake(f.name)}: ${pyType(f.type)}`),
        "",
      ]),
      "",
      region(
        `${role} -> ${from}`,
        "# HELLO <version> <software>: frozen, identical in every protocol version",
        "#   version - another value tests the mismatch error",
        `def hello(software: str, version: int = VERSION) -> bytes:`,
        `    return _line("HELLO", _int(version, -0x80000000, 0x7FFFFFFF), _str(software))`,
        sent.map((m) => [
          "",
          "",
          documentation(m, "", "#"),
          `def ${fmt.snake(m.name)}(${params(m)}) -> bytes:`,
          `    return _line(${[`"${m.command}"`, ...m.fields.map((f) => encodeExpression(f))].join(", ")})`,
        ]),
      ),
      "",
      "",
      region(
        `${from} -> ${role}`,
        "@dataclass(frozen=True, slots=True)",
        "class ParseError:",
        "    ignored: bool",
        "    reason: str",
        "",
        "",
        "# HELLO <version> <software>",
        "@dataclass(frozen=True, slots=True)",
        "class Hello:",
        "    version: int",
        "    software: str",
        "",
        "",
        "# ERR <code> <message>",
        "@dataclass(frozen=True, slots=True)",
        "class PluginError:",
        "    code: str",
        "    message: str",
        received.map((m) => [
          "",
          "",
          documentation(m, "", "#"),
          "@dataclass(frozen=True, slots=True)",
          `class ${m.name}:`,
          m.fields.length > 0
            ? m.fields.map((f) => `    ${fmt.snake(f.name)}: ${pyType(f.type)}`)
            : "    pass",
        ]),
        "",
        "",
        `${union} = ${["Hello", "PluginError", ...received.map((m) => m.name)].join(" | ")}`,
        "",
        "",
        `def parse(line: str | bytes) -> ${union} | ParseError:`,
        "    if isinstance(line, bytes):",
        '        line = line.decode("utf-8", "replace")',
        `    line = line.removesuffix("\\n").removesuffix("\\r")`,
        "    if not line:",
        '        return ParseError(True, "empty line")',
        `    fields = line.split("\\t")`,
        "    parser = _PARSERS.get(fields[0])",
        "    if parser is None:",
        `        return ParseError(True, f"unknown command '{fields[0]}'")`,
        "    try:",
        "        return parser(fields)",
        "    except _Bad as e:",
        "        return ParseError(e.ignored, fields[0] + str(e))",
        "",
        "",
        "def _parse_hello(fields: list[str]) -> Hello:",
        "    if len(fields) < 2:",
        '        raise _Bad(None, "missing the protocol version")',
        '    version = _read_int(fields[1], "protocolVersion", -0x80000000, 0x7FFFFFFF)',
        '    return Hello(version, fields[2] if len(fields) >= 3 else "")',
        "",
        "",
        "def _parse_plugin_error(fields: list[str]) -> PluginError:",
        "    if len(fields) < 3:",
        '        raise _Bad(None, "expected a code and a message")',
        '    return PluginError(fields[1], "\\t".join(fields[2:]))',
        received.map((m) => [
          "",
          "",
          `def _parse_${fmt.snake(m.name)}(fields: list[str]) -> ${m.name}:`,
          `    _expect_fields(fields, ${m.fields.length})`,
          `    return ${m.name}(${m.fields.map((f, i) => readExpression(f, `fields[${i + 1}]`)).join(", ")})`,
        ]),
        "",
        "",
        "_PARSERS = {",
        `    "HELLO": _parse_hello,`,
        `    "ERR": _parse_plugin_error,`,
        received.map((m) => `    "${m.command}": _parse_${fmt.snake(m.name)},`),
        "}",
      ),
      "",
      "",
      region(
        "codec",
        `_SEPARATORS = str.maketrans("\\t\\r\\n", "   ")`,
        '_INT = re.compile(r"-?[0-9]+")',
        reads.has("fixed") && `_DECIMAL = re.compile(r"-?(?:[0-9]+\\.?[0-9]*|\\.[0-9]+)")`,
        `_ASCII_SPACE = " \\t\\r\\n\\f\\v"`,
        "",
        "",
        defs(
          [
            "def valid_username(username: str) -> str | None:",
            "    trimmed = username.strip(_ASCII_SPACE)",
            "    return None if _check_username(trimmed) else trimmed",
          ],
          [
            "def normalize_name(username: str) -> str:",
            '    return "".join(c.lower() if "A" <= c <= "Z" else c for c in username.strip(_ASCII_SPACE))',
          ],
          [
            "def _check_username(trimmed: str) -> str | None:",
            '    if any(c in "\\t\\n\\r\\0" for c in trimmed):',
            '        return "contains a tab, newline or NUL"',
            '    units = len(trimmed.encode("utf-16-le")) // 2',
            "    if not MIN_USERNAME <= units <= MAX_USERNAME:",
            `        return "must be ${minLength}-${maxLength} characters"`,
            "    return None",
          ],
          [
            "def _line(*fields: str) -> bytes:",
            `    return ("\\t".join(fields) + "\\n").encode("utf-8")`,
          ],
          ["def _str(v: str) -> str:", "    return str(v).translate(_SEPARATORS)"],
          writes.has("bool") && ["def _bool(v: bool) -> str:", '    return "1" if v else "0"'],
          [
            "def _int(v: int, lo: int, hi: int) -> str:",
            "    if not lo <= int(v) <= hi:",
            '        raise ValueError(f"{v} is out of range [{lo}, {hi}]")',
            "    return str(int(v))",
          ],
          writes.has("fixed") && [
            "def _fixed(v: float, lo: float, hi: float, scale: int) -> str:",
            "    v = 0.0 if math.isnan(v) else min(hi, max(lo, float(v)))",
            "    n = math.floor(v * scale + 0.5)",
            '    sign = "-" if n < 0 else ""',
            "    n = abs(n)",
            '    return f"{sign}{n // scale}.{n % scale:0{len(str(scale)) - 1}d}"',
          ],
          [
            "class _Bad(Exception):",
            "    def __init__(self, field: str | None, why: str, value: str | None = None, ignored: bool = False):",
            `        where = ": " if field is None else f" {field}: "`,
            `        super().__init__(where + why + ("" if value is None else f" ('{value}')"))`,
            "        self.ignored = ignored",
          ],
          [
            "def _expect_fields(fields: list[str], want: int) -> None:",
            "    if len(fields) != want + 1:",
            '        raise _Bad(None, f"expected {want} fields, got {len(fields) - 1}")',
          ],
          reads.has("str") && [
            "def _read_str(s: str, field: str, non_empty: bool) -> str:",
            "    if non_empty and not s:",
            '        raise _Bad(field, "must not be empty", s)',
            "    return s",
          ],
          reads.has("username") && [
            "def _read_username(s: str, field: str) -> str:",
            "    trimmed = s.strip(_ASCII_SPACE)",
            "    why = _check_username(trimmed)",
            "    if why:",
            "        raise _Bad(field, why, s)",
            "    return trimmed",
          ],
          reads.has("bool") && [
            "def _read_bool(s: str, field: str) -> bool:",
            '    if s not in ("0", "1"):',
            '        raise _Bad(field, "expected 0 or 1", s)',
            '    return s == "1"',
          ],
          [
            "def _read_int(s: str, field: str, lo: int, hi: int) -> int:",
            "    if not _INT.fullmatch(s):",
            '        raise _Bad(field, "expected an integer", s)',
            "    v = int(s)",
            "    if not lo <= v <= hi:",
            '        raise _Bad(field, "out of range", s)',
            "    return v",
          ],
          reads.has("fixed") && [
            "def _read_fixed(s: str, field: str, lo: float, hi: float) -> float:",
            "    if not _DECIMAL.fullmatch(s):",
            '        raise _Bad(field, "expected a decimal number", s)',
            "    return min(hi, max(lo, float(s)))",
          ],
          reads.has("enum") && [
            "def _read_enum(cls, s: str, field: str, open_: bool):",
            "    try:",
            "        return cls(s)",
            "    except ValueError:",
            '        raise _Bad(field, "unknown value", s, open_) from None',
          ],
          readUses.records.length > 0 && [
            "def _read_list[T](s: str, field: str, shape: str, width: int, item: Callable[[list[str]], T]) -> list[T]:",
            "    if not s:",
            "        return []",
            "    out = []",
            `    for it in s.split("${LIST_SEPARATOR}"):`,
            `        p = it.split("${ITEM_SEPARATOR}")`,
            "        try:",
            "            if len(p) != width:",
            "                raise _Bad(None, shape)",
            "            out.append(item(p))",
            "        except _Bad:",
            `            raise _Bad(field, f"expected {shape} items joined by '${LIST_SEPARATOR}'", s) from None`,
            "    return out",
          ],
          ...readUses.records.map(recordReader),
          writeUses.records.length > 0 && [
            "def _list[T](items: list[T], encode: Callable[[T], str]) -> str:",
            `    return "${LIST_SEPARATOR}".join(encode(it) for it in items)`,
          ],
          ...writeUses.records.map(recordWriter),
        ),
      ),
      "",
    );

    files.set("protocol_gen.py", content);
  },
});
