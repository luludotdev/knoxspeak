import { otherSide } from "#/dsl.ts";
import type { Field, FieldType, Message, RecordDef, Value } from "#/model.ts";
import { schemaError } from "#/model.ts";
import type { Check, Line } from "./_emitter.ts";
import {
  asList,
  asNumber,
  asString,
  checksOf,
  escapeString,
  enumMember,
  fieldValues,
  testId,
  ITEM_SEPARATOR,
  LIST_SEPARATOR,
  defineEmitter,
  documentation,
  fmt,
  itemShape,
  lines,
  usesOf,
} from "./_emitter.ts";

// #region types
const javaType = (t: FieldType): string => {
  switch (t.kind) {
    case "str":
    case "username":
      return "String";
    case "bool":
      return "boolean";
    case "u32":
    case "i32":
      return "int";
    case "fixed":
      return "float";
    case "enum":
      return t.def.name;
    case "list":
      return `List<${t.record.name}>`;
  }
};

const floatLiteral = (n: number): string => `${n}f`;

const params = (m: Message): string => {
  return m.fields.map((f) => `${javaType(f.type)} ${f.name}`).join(", ");
};

const argList = (m: Message): string => m.fields.map((f) => f.name).join(", ");
// #endregion

// #region encode
const appendValue = (t: FieldType, target: string, v: string): string => {
  switch (t.kind) {
    case "str":
    case "username":
      return `appendSanitized(${target}, ${v});`;
    case "bool":
      return `${target}.append(${v} ? '1' : '0');`;
    case "u32":
      return `${target}.append(Integer.toUnsignedLong(${v}));`;
    case "i32":
      return `${target}.append(${v});`;
    case "fixed": {
      const min = floatLiteral(t.min);
      const max = floatLiteral(t.max);
      return `appendFixed(${target}, Math.clamp(${v}, ${min}, ${max}), ${t.decimals});`;
    }
    case "enum":
      return `${target}.append(${v}.wire);`;
    case "list":
      return `appendList(${target}, ${v}, (b, it) -> append${t.record.name}(b, it));`;
  }
};

const appendStatement = (f: Field): string => appendValue(f.type, "sb.append('\\t')", f.name);

const recordWriter = (r: RecordDef): Line[] => [
  "",
  `    private static void append${r.name}(StringBuilder sb, ${r.name} v) {`,
  r.fields.map(
    (f, i) =>
      `        ${appendValue(f.type, i === 0 ? "sb" : `sb.append('${ITEM_SEPARATOR}')`, `v.${f.name}()`)}`,
  ),
  "    }",
];
// #endregion

// #region decode
const readExpression = (f: Field, src: string): string => {
  const t = f.type;
  const name = `"${f.name}"`;
  switch (t.kind) {
    case "str":
      return `readStr(${src}, ${name}, ${t.nonEmpty})`;
    case "username":
      return `readUsername(${src}, ${name})`;
    case "bool":
      return `readBool(${src}, ${name})`;
    case "u32":
      return `readU32(${src}, ${name})`;
    case "i32":
      return `readI32(${src}, ${name})`;
    case "fixed":
      return `readFixed(${src}, ${name}, ${floatLiteral(t.min)}, ${floatLiteral(t.max)})`;
    case "enum":
      return `readEnum(${t.def.name}.parse(${src}), ${src}, ${name}, ${t.def.open})`;
    case "list": {
      const shape = `"${itemShape(t.record)}"`;
      return `readList(${src}, ${name}, ${shape}, ${t.record.fields.length}, p -> ${fmt.lowerFirst(t.record.name)}Of(p))`;
    }
  }
};

const recordReader = (r: RecordDef): Line[] => [
  "",
  `    private static ${r.name} ${fmt.lowerFirst(r.name)}Of(String[] p) {`,
  `        return new ${r.name}(${r.fields.map((f, i) => readExpression(f, `p[${i}]`)).join(", ")});`,
  "    }",
];
// #endregion

// #region tests
const javaString = (s: string, suffix = ""): string => `"${escapeString(s)}${suffix}"`;

const javaLiteral = (cls: string, t: FieldType, v: Value | undefined): string => {
  switch (t.kind) {
    case "str":
    case "username":
      return javaString(asString(v));
    case "bool":
      return v === true ? "true" : "false";
    case "u32":
      return asNumber(v) >= 2 ** 31 ? `(int) ${asNumber(v)}L` : String(asNumber(v));
    case "i32":
      return asNumber(v) === -(2 ** 31) ? "Integer.MIN_VALUE" : String(asNumber(v));
    case "fixed":
      return floatLiteral(asNumber(v));
    case "enum":
      return `${cls}.${t.def.name}.${fmt.upperSnake(enumMember(t, v).name)}`;
    case "list": {
      const record = t.record;
      const values = asList(v).map(
        (it) =>
          `new ${cls}.${record.name}(${fieldValues(record.fields, it, (ft, fv) => javaLiteral(cls, ft, fv)).join(", ")})`,
      );
      return `List.of(${values.join(", ")})`;
    }
  }
};
// #endregion

const region = (label: string | undefined, ...l: Line[]): string =>
  lines(
    `    //region${label !== undefined && label !== "" ? " " + label : ""}`,
    ...l,
    "    //endregion",
  );

type Args = { readonly javaClass: string; readonly javaPackage: string };
export const emitJava = defineEmitter({
  parseArgs: (raw): Args | false => {
    const javaClass = raw.class ?? "ProtocolGen";
    if (typeof javaClass !== "string" || javaClass === "") {
      console.log("invalid --class, expected string");
      return false;
    }

    const javaPackage = raw.package ?? "dev.lulu.knoxspeak";
    if (typeof javaPackage !== "string" || javaPackage === "") {
      console.log("invalid --package, expected string");
      return false;
    }

    return { javaClass, javaPackage };
  },

  emit: ({ protocol, role, banner }, { javaClass, javaPackage }, files) => {
    const from = otherSide(role);
    const received = protocol.messages.filter((m) => m.from === from);
    const sent = protocol.messages.filter((m) => m.from === role);
    const iface = `${fmt.upperFirst(from)}Message`;
    const readUses = usesOf(received);
    const writeUses = usesOf(sent);
    const reads = readUses.kinds;
    const hasLists = protocol.records.length > 0;
    const { minLength, maxLength } = protocol.username;

    const content = lines(
      banner.map((it) => "// " + it),
      `package ${javaPackage};`,
      "",
      hasLists && [
        "import java.util.ArrayList;",
        "import java.util.List;",
        readUses.records.length > 0 && "import java.util.function.Function;",
        writeUses.records.length > 0 && "import java.util.function.BiConsumer;",
        "",
      ],
      `public final class ${javaClass} {`,
      `    public static final int VERSION = ${protocol.version};`,
      `    public static final int DEFAULT_PORT = ${protocol.port};`,
      `    public static final int MAX_LINE_BYTES = ${protocol.maxLineBytes};`,
      "",
      `    public static final int MIN_USERNAME = ${minLength};`,
      `    public static final int MAX_USERNAME = ${maxLength};`,
      "",
      `    private ${javaClass}() {`,
      "    }",
      "",
      protocol.enums.flatMap((e) => [
        `    public enum ${e.name} {`,
        ...e.members.map(
          (m, i) =>
            `        ${fmt.upperSnake(m.name)}("${m.value}")${i === e.members.length - 1 ? ";" : ","}`,
        ),
        "",
        "        public final String wire;",
        "",
        `        ${e.name}(String wire) {`,
        "            this.wire = wire;",
        "        }",
        "",
        `        public static ${e.name} parse(String wire) {`,
        "            return switch (wire) {",
        ...e.members.map((m) => `                case "${m.value}" -> ${fmt.upperSnake(m.name)};`),
        "                default -> null;",
        "            };",
        "        }",
        "    }",
        "",
      ]),
      protocol.records.flatMap((rec) => [
        `    // ${itemShape(rec)}, joined by '${LIST_SEPARATOR}' in lists`,
        `    public record ${rec.name}(${rec.fields.map((f) => `${javaType(f.type)} ${f.name}`).join(", ")}) {`,
        "    }",
        "",
      ]),
      region(
        `${role} -> ${from}`,
        "    // HELLO <protocolVersion> <modVersion>",
        "    public static StringBuilder appendHello(StringBuilder sb, String modVersion) {",
        `        sb.append("HELLO\\t").append(VERSION).append('\\t');`,
        "        return appendSanitized(sb, modVersion).append('\\n');",
        "    }",
        "",
        "    public static String hello(String modVersion) {",
        "        return appendHello(new StringBuilder(32), modVersion).toString();",
        "    }",
        "",
        sent.map((m) => [
          "",
          documentation(m, "    "),
          `    public static StringBuilder append${m.name}(StringBuilder sb${m.fields.length > 0 ? ", " : ""}${params(
            m,
          )}) {`,
          `        sb.append("${m.command}");`,
          m.fields.map((f) => `        ${appendStatement(f)}`),
          `        return sb.append('\\n');`,
          "    }",
          "",
          `    public static String ${fmt.lowerFirst(m.name)}(${params(m)}) {`,
          `        return append${m.name}(new StringBuilder(64)${m.fields.length > 0 ? ", " : ""}${argList(m)}).toString();`,
          "    }",
        ]),
      ),
      "",
      region(
        `${from} -> ${role}`,
        `    public sealed interface Parsed permits ${iface}, ParseError {`,
        "    }",
        "",
        "    public record ParseError(boolean ignored, String reason) implements Parsed {",
        "    }",
        "",
        `    public sealed interface ${iface} extends Parsed permits ${["Hello", "PluginError", ...received.map((m) => m.name)].join(", ")} {`,
        "    }",
        "",
        "    // HELLO <protocolVersion> <pluginVersion>",
        `    public record Hello(int protocolVersion, String pluginVersion) implements ${iface} {`,
        "    }",
        "",
        "    // ERR <code> <message>",
        `    public record PluginError(String code, String message) implements ${iface} {`,
        `        public ${protocol.errorCode.name} kind() {`,
        `            return ${protocol.errorCode.name}.parse(code);`,
        "        }",
        "    }",
        received.flatMap((m) => [
          "",
          documentation(m, "    "),
          `    public record ${m.name}(${params(m)}) implements ${iface} {`,
          "    }",
        ]),
        "",
        "    public static Parsed parse(String line) {",
        `        if (line.endsWith("\\n")) line = line.substring(0, line.length() - 1);`,
        `        if (line.endsWith("\\r")) line = line.substring(0, line.length() - 1);`,
        '        if (line.isEmpty()) return new ParseError(true, "empty line");',
        `        String[] fields = line.split("\\t", -1);`,
        "        try {",
        "            return switch (fields[0]) {",
        '                case "HELLO" -> parseHello(fields);',
        '                case "ERR" -> parsePluginError(fields);',
        ...received.map((m) => `                case "${m.command}" -> parse${m.name}(fields);`),
        `                default -> new ParseError(true, "unknown command '" + fields[0] + "'");`,
        "            };",
        "        } catch (Bad e) {",
        "            return new ParseError(e.ignored, fields[0] + e.getMessage());",
        "        }",
        "    }",
        "",
        "    private static Hello parseHello(String[] fields) {",
        '        if (fields.length < 2) throw new Bad(null, "missing the protocol version", null, false);',
        '        return new Hello(readI32(fields[1], "protocolVersion"), fields.length >= 3 ? fields[2] : "");',
        "    }",
        "",
        "    private static PluginError parsePluginError(String[] fields) {",
        '        if (fields.length < 3) throw new Bad(null, "expected a code and a message", null, false);',
        '        return new PluginError(fields[1], String.join("\\t", java.util.Arrays.copyOfRange(fields, 2, fields.length)));',
        "    }",
        received.map((m) => [
          "",
          `    private static ${m.name} parse${m.name}(String[] fields) {`,
          `        expectFields(fields, ${m.fields.length});`,
          m.fields.length === 0
            ? `        return new ${m.name}();`
            : [
                `        return new ${m.name}(`,
                m.fields.map(
                  (f, i) =>
                    `            ${readExpression(f, `fields[${i + 1}]`)}${i === m.fields.length - 1 ? ");" : ","}`,
                ),
              ],
          "    }",
        ]),
      ),
      "",
      region(
        "codec",
        "    public static StringBuilder appendSanitized(StringBuilder sb, String value) {",
        "        if (value == null) return sb;",
        "        for (int i = 0; i < value.length(); i++) {",
        "            char c = value.charAt(i);",
        `            sb.append(c == '\\t' || c == '\\n' || c == '\\r' ? ' ' : c);`,
        "        }",
        "        return sb;",
        "    }",
        "",
        "    public static StringBuilder appendFixed(StringBuilder sb, float v, int decimals) {",
        "        long scale = 10;",
        "        for (int i = 1; i < decimals; i++) scale *= 10;",
        "        long n = Math.round((double) v * scale);",
        "        if (n < 0) {",
        "            sb.append('-');",
        "            n = -n;",
        "        }",
        "        sb.append(n / scale).append('.');",
        "        long frac = n % scale;",
        "        for (long d = scale / 10; d > 1 && frac < d; d /= 10) {",
        "            sb.append('0');",
        "        }",
        "        return sb.append(frac);",
        "    }",
        "",
        "    public static String validUsername(String username) {",
        "        if (username == null) return null;",
        "        String trimmed = trimAscii(username);",
        "        return checkUsername(trimmed) == null ? trimmed : null;",
        "    }",
        "",
        "    public static String normalizeName(String username) {",
        '        if (username == null) return "";',
        "        String s = trimAscii(username);",
        "        StringBuilder sb = new StringBuilder(s.length());",
        "        for (int i = 0; i < s.length(); i++) {",
        "            char c = s.charAt(i);",
        "            sb.append(c >= 'A' && c <= 'Z' ? (char) (c + ('a' - 'A')) : c);",
        "        }",
        "        return sb.toString();",
        "    }",
        "",
        "    private static boolean isAsciiSpace(char c) {",
        "        return c == ' ' || c == '\\t' || c == '\\r' || c == '\\n' || c == '\\f' || c == 0x0B;",
        "    }",
        "",
        "    private static String trimAscii(String s) {",
        "        int b = 0, e = s.length();",
        "        while (b < e && isAsciiSpace(s.charAt(b))) b++;",
        "        while (e > b && isAsciiSpace(s.charAt(e - 1))) e--;",
        "        return s.substring(b, e);",
        "    }",
        "",
        "    private static String checkUsername(String trimmed) {",
        "        for (int i = 0; i < trimmed.length(); i++) {",
        "            char c = trimmed.charAt(i);",
        `            if (c == '\\t' || c == '\\n' || c == '\\r' || c == 0) return "contains a tab, newline or NUL";`,
        "        }",
        "        int n = trimmed.length();",
        `        return n < MIN_USERNAME || n > MAX_USERNAME ? "must be ${minLength}-${maxLength} characters" : null;`,
        "    }",
        "",
        "    private static final class Bad extends RuntimeException {",
        "        @java.io.Serial",
        "        private static final long serialVersionUID = 1L;",
        "",
        "        final boolean ignored;",
        "",
        "        Bad(String field, String why, String value, boolean ignored) {",
        `            super((field == null ? ": " : " " + field + ": ") + why + (value == null ? "" : " ('" + value + "')"), null, false, false);`,
        "            this.ignored = ignored;",
        "        }",
        "    }",
        "",
        "    private static void expectFields(String[] fields, int want) {",
        "        if (fields.length != want + 1) {",
        '            throw new Bad(null, "expected " + want + " fields, got " + (fields.length - 1), null, false);',
        "        }",
        "    }",
        reads.has("str") && [
          "",
          "    private static String readStr(String s, String field, boolean nonEmpty) {",
          '        if (nonEmpty && s.isEmpty()) throw new Bad(field, "must not be empty", s, false);',
          "        return s;",
          "    }",
        ],
        reads.has("username") && [
          "",
          "    private static String readUsername(String s, String field) {",
          "        String trimmed = trimAscii(s);",
          "        String why = checkUsername(trimmed);",
          "        if (why != null) throw new Bad(field, why, s, false);",
          "        return trimmed;",
          "    }",
        ],
        reads.has("bool") && [
          "",
          "    private static boolean readBool(String s, String field) {",
          '        if (s.equals("1")) return true;',
          '        if (s.equals("0")) return false;',
          '        throw new Bad(field, "expected 0 or 1", s, false);',
          "    }",
        ],
        reads.has("enum") && [
          "",
          "    private static <E extends Enum<E>> E readEnum(E value, String s, String field, boolean open) {",
          '        if (value == null) throw new Bad(field, "unknown value", s, open);',
          "        return value;",
          "    }",
        ],
        readUses.records.length > 0 && [
          "",
          "    private static <T> List<T> readList(String s, String field, String shape, int width, Function<String[], T> item) {",
          "        if (s.isEmpty()) return List.of();",
          `        String[] items = s.split("${LIST_SEPARATOR}", -1);`,
          "        List<T> out = new ArrayList<>(items.length);",
          "        for (String it : items) {",
          `            String[] p = it.split("${ITEM_SEPARATOR}", -1);`,
          "            try {",
          "                if (p.length != width) throw new Bad(null, shape, null, false);",
          "                out.add(item.apply(p));",
          "            } catch (Bad e) {",
          `                throw new Bad(field, "expected " + shape + " items joined by '${LIST_SEPARATOR}'", s, false);`,
          "            }",
          "        }",
          "        return List.copyOf(out);",
          "    }",
          readUses.records.flatMap(recordReader),
        ],
        writeUses.records.length > 0 && [
          "",
          "    private static <T> void appendList(StringBuilder sb, List<T> items, BiConsumer<StringBuilder, T> item) {",
          "        for (int i = 0; i < items.size(); i++) {",
          `            if (i > 0) sb.append('${LIST_SEPARATOR}');`,
          "            item.accept(sb, items.get(i));",
          "        }",
          "    }",
          writeUses.records.flatMap(recordWriter),
        ],
        "",
        "    private static long readDigits(String s, String field, int from) {",
        '        if (s.length() <= from) throw new Bad(field, "expected an integer", s, false);',
        '        if (s.length() - from > 10) throw new Bad(field, "out of range", s, false);',
        "        long v = 0;",
        "        for (int i = from; i < s.length(); i++) {",
        "            char c = s.charAt(i);",
        `            if (c < '0' || c > '9') throw new Bad(field, "expected an integer", s, false);`,
        "            v = v * 10 + (c - '0');",
        "        }",
        "        return v;",
        "    }",
        reads.has("u32") && [
          "",
          "    private static int readU32(String s, String field) {",
          "        long v = readDigits(s, field, 0);",
          '        if (v > 0xFFFFFFFFL) throw new Bad(field, "out of range", s, false);',
          "        return (int) v;",
          "    }",
        ],
        "",
        "    private static int readI32(String s, String field) {",
        '        boolean negative = s.startsWith("-");',
        "        long v = readDigits(s, field, negative ? 1 : 0);",
        "        v = negative ? -v : v;",
        '        if (v < Integer.MIN_VALUE || v > Integer.MAX_VALUE) throw new Bad(field, "out of range", s, false);',
        "        return (int) v;",
        "    }",
        reads.has("fixed") && [
          "",
          "    private static float readFixed(String s, String field, float lo, float hi) {",
          '        int i = s.startsWith("-") ? 1 : 0;',
          "        double value = 0, scale = 1;",
          "        boolean anyDigit = false, inFraction = false;",
          "        for (; i < s.length(); i++) {",
          "            char c = s.charAt(i);",
          "            if (c == '.' && !inFraction) {",
          "                inFraction = true;",
          "            } else if (c >= '0' && c <= '9') {",
          "                anyDigit = true;",
          "                if (inFraction) {",
          "                    scale /= 10;",
          "                    value += (c - '0') * scale;",
          "                } else {",
          "                    value = value * 10 + (c - '0');",
          "                }",
          "            } else {",
          '                throw new Bad(field, "expected a decimal number", s, false);',
          "            }",
          "        }",
          '        if (!anyDigit) throw new Bad(field, "expected a decimal number", s, false);',
          '        return Math.clamp((float) (s.startsWith("-") ? -value : value), lo, hi);',
          "    }",
        ],
      ),
      "}",
    );

    files.set(`${javaClass}.java`, content);
  },

  emitTests: ({ protocol, role, banner }, { javaClass, javaPackage }, files) => {
    const from = otherSide(role);
    const testClass = `${javaClass}Test`;
    const used = new Map<string, string>();
    const methodName = (m: Message, c: Check): string => {
      const name = fmt.lowerFirst(m.name) + fmt.upperFirst(testId(c.title));
      const other = used.get(name);
      if (other !== undefined) {
        schemaError(m.name, `tests "${other}" and "${c.title}" are both Java method ${name}`);
      }

      used.set(name, c.title);
      return name;
    };

    const literal = (t: FieldType, v: Value | undefined): string => javaLiteral(javaClass, t, v);
    const testMethod = (m: Message, c: Check, body: Line[]): Line[] => [
      "",
      "    @Test",
      `    @DisplayName(${javaString(`${m.command} ${c.title}`)})`,
      `    void ${methodName(m, c)}() {`,
      body.map((l) => (typeof l === "string" ? "        " + l : l)),
      "    }",
    ];

    const checks = (m: Message): Line[] => {
      const test = (c: Check): Line[] => {
        const parse = `var r = ${javaClass}.parse(${javaString(c.line)});`;
        switch (c.kind) {
          case "encode": {
            const args = fieldValues(m.fields, c.data, literal).join(", ");
            const call = `${javaClass}.${fmt.lowerFirst(m.name)}(${args})`;
            return testMethod(m, c, [`assertEquals(${javaString(c.line, "\\n")}, ${call});`]);
          }

          case "parse": {
            const args = fieldValues(m.fields, c.data, literal).join(", ");
            return testMethod(m, c, [
              parse,
              `assertEquals(new ${javaClass}.${m.name}(${args}), r);`,
            ]);
          }

          case "reject":
            return testMethod(m, c, [
              parse,
              c.ignored === undefined && c.reason === undefined
                ? `assertInstanceOf(${javaClass}.ParseError.class, r);`
                : `var e = assertInstanceOf(${javaClass}.ParseError.class, r);`,
              c.ignored !== undefined && `assertEquals(${c.ignored}, e.ignored());`,
              c.reason !== undefined && `assertEquals(${javaString(c.reason)}, e.reason());`,
            ]);
        }
      };

      return checksOf(m, { encodes: m.from === role, parses: m.from === from }).map(test);
    };

    const body = lines(protocol.messages.map(checks));
    const content = lines(
      banner.map((it) => "// " + it),
      `package ${javaPackage};`,
      "",
      body.includes("List.of(") && "import java.util.List;",
      "import org.junit.jupiter.api.DisplayName;",
      "import org.junit.jupiter.api.Test;",
      "",
      "import static org.junit.jupiter.api.Assertions.assertEquals;",
      "import static org.junit.jupiter.api.Assertions.assertInstanceOf;",
      "",
      `class ${testClass} {`,
      body,
      "}",
    );

    files.set(`${testClass}.java`, content);
  },
});
