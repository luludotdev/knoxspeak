import { otherSide } from "#/dsl.ts";
import type { Data, Field, FieldType, MeshMessage, RecordDef, Value } from "#/model.ts";
import type { Check, Line } from "./_emitter.ts";
import {
  asList,
  asNumber,
  asString,
  checksOf,
  escapeString,
  enumMember,
  fieldValues,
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

// #region types
const memberType = (t: FieldType): string => {
  switch (t.kind) {
    case "str":
    case "username":
      return "std::string";
    case "bool":
      return "bool";
    case "u32":
      return "std::uint32_t";
    case "i32":
      return "std::int32_t";
    case "fixed":
      return "float";
    case "enum":
      return t.def.name;
    case "list":
      return `std::vector<${t.record.name}>`;
  }
};

const memberInit = (t: FieldType): string => {
  switch (t.kind) {
    case "str":
    case "username":
    case "list":
      return "";
    case "bool":
      return " = false";
    case "u32":
    case "i32":
      return " = 0";
    case "fixed":
      return " = 0.0f";
    case "enum":
      return ` = ${t.def.name}::${t.def.members[0].name}`;
  }
};

const paramType = (t: FieldType): string =>
  t.kind === "str" || t.kind === "username"
    ? "std::string_view"
    : t.kind === "list"
      ? `const ${memberType(t)}&`
      : memberType(t);

const floatLiteral = (n: number): string => {
  const s = String(n);
  return (s.includes(".") || s.includes("e") ? s : `${s}.0`) + "f";
};

const messageStruct = (m: MeshMessage): Line[] => [
  "",
  documentation(m, ""),
  m.fields.length === 0 ? `struct ${m.name} {};` : `struct ${m.name} {`,
  m.fields.length > 0 && [
    m.fields.map((f) => `    ${memberType(f.type)} ${f.name}${memberInit(f.type)};`),
    "",
    `    bool operator==(const ${m.name}&) const = default;`,
    "};",
  ],
];
// #endregion

// #region encode
const appendStatement = (f: Field, v = f.name): string => {
  const t = f.type;
  switch (t.kind) {
    case "str":
    case "username":
      return `appendStr(out, ${v});`;
    case "bool":
      return `out.push_back(${v} ? '1' : '0');`;
    case "u32":
    case "i32":
      return `appendInt(out, ${v});`;
    case "fixed":
      return `appendFixed(out, ${v}, ${floatLiteral(t.min)}, ${floatLiteral(t.max)}, ${scaleOf(t.decimals)});`;
    case "enum":
      return `out += toString(${v});`;
    case "list":
      return `appendList(out, ${v}, append${t.record.name});`;
  }
};

const encoderSignature = (m: MeshMessage): string =>
  `std::string encode${m.name}(${m.fields.map((f) => `${paramType(f.type)} ${f.name}`).join(", ")})`;

const encoderDecl = (m: MeshMessage): Line[] => [
  "",
  documentation(m, ""),
  `[[nodiscard]] ${encoderSignature(m)};`,
];

const encoderDef = (m: MeshMessage, prefix: string, newline: boolean): Line[] => [
  `${encoderSignature(m)} {`,
  m.fields.length === 0
    ? `    return "${prefix}${newline ? "\\n" : ""}";`
    : [
        `    std::string out = "${prefix}";`,
        ...m.fields.flatMap((f) => [`    out.push_back('\\t');`, `    ${appendStatement(f)}`]),
        newline && `    out.push_back('\\n');`,
        "    return out;",
      ],
  "}",
  "",
];

const recordAppender = (r: RecordDef): string[] => [
  `void append${r.name}(std::string& out, const ${r.name}& v) {`,
  ...r.fields
    .flatMap((f, i) => [
      i > 0 ? `    out.push_back('${ITEM_SEPARATOR}');` : null,
      `    ${appendStatement(f, `v.${f.name}`)}`,
    ])
    .filter((l): l is string => l !== null),
  "}",
  "",
];

const appendFixedHelper = [
  "void appendFixed(std::string& out, float v, float lo, float hi, std::int64_t scale) {",
  "    const double clamped = std::isnan(v) ? 0.0 : static_cast<double>(std::clamp(v, lo, hi));",
  "    auto n = static_cast<std::int64_t>(std::floor(clamped * static_cast<double>(scale) + 0.5));",
  "    if (n < 0) {",
  "        out.push_back('-');",
  "        n = -n;",
  "    }",
  "    appendInt(out, n / scale);",
  "    out.push_back('.');",
  "    const auto frac = n % scale;",
  "    for (auto d = scale / 10; d > 1 && frac < d; d /= 10) {",
  "        out.push_back('0');",
  "    }",
  "    appendInt(out, frac);",
  "}",
  "",
];
// #endregion

// #region decode
const readCall = (
  t: Exclude<FieldType, { kind: "enum" | "list" }>,
  src: string,
  dst: string,
): string => {
  switch (t.kind) {
    case "str":
      return `readStr(${src}, ${dst}, ${t.nonEmpty})`;
    case "username":
      return `readUsername(${src}, ${dst})`;
    case "bool":
      return `readBool(${src}, ${dst})`;
    case "u32":
    case "i32":
      return `readInt(${src}, ${dst})`;
    case "fixed":
      return `readFixed(${src}, ${dst}, ${floatLiteral(t.min)}, ${floatLiteral(t.max)})`;
  }
};

const readStatements = (f: Field, i: number): string[] => {
  const t = f.type;
  const src = `f.v[${i}]`;
  const dst = `m.${f.name}`;
  const fail = (why: string, ignored = false) =>
    `return badField(cmd, "${f.name}", ${src}, ${why}${ignored ? ", true" : ""});`;

  if (t.kind === "enum") {
    return [
      `if (const auto v = parse${t.def.name}(${src})) {`,
      `    ${dst} = *v;`,
      "} else {",
      `    ${fail('"unknown value"', t.def.open)}`,
      "}",
    ];
  }

  if (t.kind === "list") {
    const why = `"expected ${itemShape(t.record)} items joined by '${LIST_SEPARATOR}'"`;
    return [
      `if (auto v = parseList<${t.record.name}>(${src}, parse${t.record.name})) {`,
      `    ${dst} = std::move(*v);`,
      "} else {",
      `    ${fail(why)}`,
      "}",
    ];
  }

  return [`if (const auto* e = ${readCall(t, src, dst)}) {`, `    ${fail("e")}`, "}"];
};

const parseBody = (m: MeshMessage): Line[] => {
  const n = m.fields.length;
  return [
    `    if (cmd == "${m.command}") {`,
    `        if (f.count != ${n + 1}) {`,
    `            return badCount(cmd, ${n}, f.count);`,
    "        }",
    n === 0
      ? `        return ${m.name}{};`
      : [
          `        ${m.name} m;`,
          m.fields.flatMap((fl, i) => readStatements(fl, i + 1).map((l) => "        " + l)),
          "        return m;",
        ],
    "    }",
  ];
};

const recordParser = (r: RecordDef): string[] => {
  const n = r.fields.length;
  return [
    `bool parse${r.name}(std::string_view s, ${r.name}& out) {`,
    `    std::array<std::string_view, ${n}> p;`,
    `    return splitItem(s, p) &&`,
    r.fields
      .map((f, i) => {
        const t = f.type as Exclude<FieldType, { kind: "enum" | "list" }>;
        return `           ${readCall(t, `p[${i}]`, `out.${f.name}`)} == nullptr`;
      })
      .join(" &&\n") + ";",
    "}",
    "",
  ];
};

const readFixedHelpers = [
  "bool parseDecimal(std::string_view s, float& out) {",
  "    const bool negative = !s.empty() && s.front() == '-';",
  "    if (negative) {",
  "        s.remove_prefix(1);",
  "    }",
  "    double value = 0.0, scale = 1.0;",
  "    bool anyDigit = false, inFraction = false;",
  "    for (char c : s) {",
  "        if (c == '.' && !inFraction) {",
  "            inFraction = true;",
  "        } else if (c >= '0' && c <= '9') {",
  "            anyDigit = true;",
  "            if (inFraction) {",
  "                scale /= 10.0;",
  "                value += (c - '0') * scale;",
  "            } else {",
  "                value = value * 10.0 + (c - '0');",
  "            }",
  "        } else {",
  "            return false;",
  "        }",
  "    }",
  "    if (!anyDigit) {",
  "        return false;",
  "    }",
  "    out = static_cast<float>(negative ? -value : value);",
  "    return true;",
  "}",
  "",
  "const char* readFixed(std::string_view s, float& out, float lo, float hi) {",
  "    if (!parseDecimal(s, out)) {",
  '        return "expected a decimal number";',
  "    }",
  "    out = std::clamp(out, lo, hi);",
  "    return nullptr;",
  "}",
  "",
];
// #endregion

// #region tests
const designated = (type: string, fields: readonly Field[], values: readonly string[]): string =>
  `${type}{${fields.map((f, i) => `.${f.name} = ${values[i]}`).join(", ")}}`;

const cppString = (s: string, prefix = "", suffix = ""): string =>
  `"${prefix}${escapeString(s)}${suffix}"`;

const cppLiteral = (t: FieldType, v: Value | undefined): string => {
  switch (t.kind) {
    case "str":
    case "username":
      return cppString(asString(v));
    case "bool":
      return v === true ? "true" : "false";
    case "u32":
      return `${asNumber(v)}u`;
    case "i32":
      return asNumber(v) === -(2 ** 31) ? "(-2147483647 - 1)" : String(asNumber(v));
    case "fixed":
      return floatLiteral(asNumber(v));
    case "enum":
      return `${t.def.name}::${enumMember(t, v).name}`;
    case "list": {
      const { name, fields } = t.record;
      const structs = asList(v).map((it) =>
        designated(name, fields, fieldValues(fields, it, cppLiteral)),
      );
      return `std::vector<${name}>{${structs.join(", ")}}`;
    }
  }
};

const cppStruct = (type: string, fields: readonly Field[], data: Data): string =>
  designated(type, fields, fieldValues(fields, data, cppLiteral));

const testCase = (title: string, body: Line[]): Line[] => [
  "",
  `TEST_CASE(${cppString(title)}, "[protocol_gen]") {`,
  body.map((l) => (typeof l === "string" ? "    " + l : l)),
  "}",
];
// #endregion

type Args = { readonly namespace: string };
export const emitCpp = defineEmitter({
  parseArgs: (raw): Args | false => {
    const namespace = raw.namespace ?? "knoxspeak::proto";
    if (typeof namespace !== "string" || namespace === "") {
      console.log("invalid --namespace, expected string");
      return false;
    }

    return { namespace };
  },

  emit: ({ protocol, role, banner: b }, { namespace: ns }, files) => {
    const banner = b.map((it) => "// " + it);
    const from = otherSide(role);
    const received = protocol.messages.filter((m) => m.from === from);
    const sent = protocol.messages.filter((m) => m.from === role);
    const variant = `${fmt.upperFirst(from)}Message`;
    const parseFn = `parse${variant}`;
    const mesh = role === "plugin" ? protocol.mesh : null;
    const meshMessages = mesh?.messages ?? [];
    const maxFields =
      Math.max(3, ...[...received, ...meshMessages].map((m) => m.fields.length + 1)) + 1;
    const reads = usesOf([...received, ...meshMessages]);
    const writes = usesOf([...sent, ...meshMessages]);
    const hasLists = protocol.records.length > 0;
    const anyFixed = reads.kinds.has("fixed") || writes.kinds.has("fixed");
    const { minLength, maxLength } = protocol.username;

    const filename = "protocol_gen";
    const header = `${filename}.hpp`;
    const source = `${filename}.cpp`;

    const hpp = lines(
      banner,
      "#pragma once",
      "",
      "#include <cstddef>",
      "#include <cstdint>",
      "#include <expected>",
      "#include <optional>",
      "#include <string>",
      "#include <string_view>",
      "#include <variant>",
      hasLists && "#include <vector>",
      "",
      `namespace ${ns} {`,
      "",
      `inline constexpr int kVersion = ${protocol.version};`,
      `inline constexpr std::uint16_t kDefaultPort = ${protocol.port};`,
      `inline constexpr std::size_t kMaxLineBytes = ${protocol.maxLineBytes};`,
      "",
      `inline constexpr std::size_t kMinUsername = ${minLength};`,
      `inline constexpr std::size_t kMaxUsername = ${maxLength};`,
      "",
      protocol.enums.flatMap((e) => [
        `enum class ${e.name} : std::uint8_t { ${e.members.map((m) => m.name).join(", ")} };`,
        `[[nodiscard]] std::optional<${e.name}> parse${e.name}(std::string_view s);`,
        `[[nodiscard]] std::string_view toString(${e.name} v);`,
        "",
      ]),
      protocol.records.flatMap((rec) => [
        `// ${itemShape(rec)}, joined by '${LIST_SEPARATOR}' in lists`,
        `struct ${rec.name} {`,
        rec.fields.map((f) => `    ${memberType(f.type)} ${f.name}${memberInit(f.type)};`),
        "",
        `    bool operator==(const ${rec.name}&) const = default;`,
        "};",
        "",
      ]),
      "struct ParseError {",
      "    bool ignored = false;",
      "    std::string reason;",
      "};",
      "",
      `// --- ${from} -> ${role} ---`,
      "",
      "// HELLO <protocolVersion> <modVersion>",
      "struct Hello {",
      "    int protocolVersion = 0;",
      "    std::string modVersion;",
      "};",
      received.map(messageStruct),
      "",
      `using ${variant} = std::variant<${["Hello", ...received.map((m) => m.name)].join(", ")}>;`,
      "",
      `[[nodiscard]] std::expected<${variant}, ParseError> ${parseFn}(std::string_view line);`,
      "",
      `// --- ${role} -> ${from} ---`,
      "",
      `// HELLO <protocolVersion> <pluginVersion>`,
      "[[nodiscard]] std::string encodeHello(std::string_view pluginVersion);",
      "",
      "// ERR <code> <message>",
      `[[nodiscard]] std::string encodeError(${protocol.errorCode.name} code, std::string_view message);`,
      sent.map(encoderDecl),
      "",
      mesh !== null && [
        `// --- plugin <-> plugin (mesh): ${mesh.tag} <kVersion> <command> <fields...> ---`,
        "",
        "namespace mesh {",
        "",
        `inline constexpr std::string_view kTag = "${mesh.tag}";`,
        `inline constexpr int kVersion = ${mesh.version};`,
        meshMessages.map(messageStruct),
        "",
        `using Message = std::variant<${meshMessages.map((m) => m.name).join(", ")}>;`,
        "",
        "// ignored: not ours, another mesh version or an unknown command",
        "[[nodiscard]] std::expected<Message, ParseError> parse(std::string_view command);",
        meshMessages.map(encoderDecl),
        "",
        "} // namespace mesh",
        "",
      ],
      "",
      "[[nodiscard]] std::string sanitizeField(std::string_view value);",
      "[[nodiscard]] std::optional<std::string> validUsername(std::string_view username);",
      "[[nodiscard]] std::string normalizeName(std::string_view username);",
      "",
      `} // namespace ${ns}`,
    );

    const cpp = lines(
      banner,
      `#include "${header}"`,
      "",
      anyFixed && "#include <algorithm>",
      "#include <array>",
      "#include <charconv>",
      writes.kinds.has("fixed") && "#include <cmath>",
      "#include <format>",
      "#include <system_error>",
      "#include <utility>",
      "",
      `namespace ${ns} {`,
      "namespace {",
      "",
      `constexpr std::size_t kMaxFields = ${maxFields};`,
      "",
      "struct Fields {",
      "    std::array<std::string_view, kMaxFields> v{};",
      "    std::size_t count = 0;",
      "};",
      "",
      "Fields split(std::string_view line) {",
      "    Fields f;",
      "    std::size_t start = 0;",
      "    while (f.count < kMaxFields) {",
      `        const auto tab = line.find('\\t', start);`,
      "        f.v[f.count++] = line.substr(start, tab == std::string_view::npos ? std::string_view::npos : tab - start);",
      "        if (tab == std::string_view::npos) {",
      "            break;",
      "        }",
      "        start = tab + 1;",
      "    }",
      "    return f;",
      "}",
      "",
      "std::unexpected<ParseError> reject(bool ignored, std::string reason) {",
      "    return std::unexpected(ParseError{.ignored = ignored, .reason = std::move(reason)});",
      "}",
      "",
      "std::unexpected<ParseError> badCount(std::string_view cmd, std::size_t want, std::size_t count) {",
      '    return reject(false, std::format("{}: expected {} fields, got {}{}", cmd, want, count - 1, count == kMaxFields ? "+" : ""));',
      "}",
      "",
      "std::unexpected<ParseError> badField(std::string_view cmd, std::string_view field, std::string_view value,",
      "                                     std::string_view why, bool ignored = false) {",
      `    return reject(ignored, std::format("{} {}: {} ('{}')", cmd, field, why, value));`,
      "}",
      "",
      "std::string_view trimAscii(std::string_view s) {",
      '    constexpr std::string_view ws = " \\t\\r\\n\\f\\v";',
      "    const auto b = s.find_first_not_of(ws);",
      "    if (b == std::string_view::npos) {",
      "        return {};",
      "    }",
      "    return s.substr(b, s.find_last_not_of(ws) - b + 1);",
      "}",
      "",
      "const char* checkUsername(std::string_view trimmed) {",
      "    std::size_t units = 0; // UTF-16 code units, as the game counts",
      "    for (unsigned char c : trimmed) {",
      "        if (c == '\\t' || c == '\\n' || c == '\\r' || c == '\\0') {",
      '            return "contains a tab, newline or NUL";',
      "        }",
      "        if ((c & 0xC0) != 0x80) {",
      "            units += c >= 0xF0 ? 2 : 1;",
      "        }",
      "    }",
      "    if (units < kMinUsername || units > kMaxUsername) {",
      `        return "must be ${minLength}-${maxLength} characters";`,
      "    }",
      "    return nullptr;",
      "}",
      "",
      reads.kinds.has("str") && [
        "const char* readStr(std::string_view s, std::string& out, bool nonEmpty) {",
        "    if (nonEmpty && s.empty()) {",
        '        return "must not be empty";',
        "    }",
        "    out.assign(s);",
        "    return nullptr;",
        "}",
        "",
      ],
      reads.kinds.has("username") && [
        "const char* readUsername(std::string_view s, std::string& out) {",
        "    const auto trimmed = trimAscii(s);",
        "    if (const auto* e = checkUsername(trimmed)) {",
        "        return e;",
        "    }",
        "    out.assign(trimmed);",
        "    return nullptr;",
        "}",
        "",
      ],
      reads.kinds.has("bool") && [
        "const char* readBool(std::string_view s, bool& out) {",
        '    if (s != "0" && s != "1") {',
        '        return "expected 0 or 1";',
        "    }",
        '    out = s == "1";',
        "    return nullptr;",
        "}",
        "",
      ],
      "template <typename T> const char* readInt(std::string_view s, T& out) {",
      "    const auto* end = s.data() + s.size();",
      "    const auto res = std::from_chars(s.data(), end, out);",
      "    if (res.ec == std::errc::result_out_of_range) {",
      '        return "out of range";',
      "    }",
      '    return res.ec == std::errc{} && res.ptr == end ? nullptr : "expected an integer";',
      "}",
      "",
      reads.kinds.has("fixed") && readFixedHelpers,
      "void appendStr(std::string& out, std::string_view s) {",
      "    for (char c : s) {",
      `        out.push_back(c == '\\t' || c == '\\n' || c == '\\r' ? ' ' : c);`,
      "    }",
      "}",
      "",
      "template <typename T> void appendInt(std::string& out, T v) {",
      "    std::array<char, 24> buf{};",
      "    const auto res = std::to_chars(buf.data(), buf.data() + buf.size(), v);",
      "    out.append(buf.data(), res.ptr);",
      "}",
      "",
      writes.kinds.has("fixed") && appendFixedHelper,
      reads.records.length > 0 && [
        "template <std::size_t N> bool splitItem(std::string_view item, std::array<std::string_view, N>& parts) {",
        "    std::size_t start = 0;",
        "    for (std::size_t i = 0; i < N; ++i) {",
        `        const auto sep = item.find('${ITEM_SEPARATOR}', start);`,
        "        if ((sep == std::string_view::npos) != (i == N - 1)) {",
        "            return false;",
        "        }",
        "        parts[i] = item.substr(start, sep == std::string_view::npos ? std::string_view::npos : sep - start);",
        "        start = sep + 1;",
        "    }",
        "    return true;",
        "}",
        "",
        "template <typename T, typename ParseItem>",
        "std::optional<std::vector<T>> parseList(std::string_view s, ParseItem parseItem) {",
        "    std::vector<T> out;",
        "    if (s.empty()) {",
        "        return out;",
        "    }",
        "    std::size_t start = 0;",
        "    for (;;) {",
        `        const auto sep = s.find('${LIST_SEPARATOR}', start);`,
        "        T item;",
        "        if (!parseItem(s.substr(start, sep == std::string_view::npos ? std::string_view::npos : sep - start), item)) {",
        "            return std::nullopt;",
        "        }",
        "        out.push_back(item);",
        "        if (sep == std::string_view::npos) {",
        "            return out;",
        "        }",
        "        start = sep + 1;",
        "    }",
        "}",
        "",
        reads.records.flatMap(recordParser),
      ],
      writes.records.length > 0 && [
        "template <typename T, typename AppendItem>",
        "void appendList(std::string& out, const std::vector<T>& items, AppendItem appendItem) {",
        "    for (std::size_t i = 0; i < items.size(); ++i) {",
        "        if (i > 0) {",
        `            out.push_back('${LIST_SEPARATOR}');`,
        "        }",
        "        appendItem(out, items[i]);",
        "    }",
        "}",
        "",
        writes.records.flatMap(recordAppender),
      ],
      "} // namespace",
      "",
      protocol.enums.flatMap((e) => [
        `std::optional<${e.name}> parse${e.name}(std::string_view s) {`,
        ...e.members.flatMap((m) => [
          `    if (s == "${m.value}") {`,
          `        return ${e.name}::${m.name};`,
          "    }",
        ]),
        "    return std::nullopt;",
        "}",
        "",
        `std::string_view toString(${e.name} v) {`,
        "    switch (v) {",
        ...e.members.flatMap((m) => [
          `    case ${e.name}::${m.name}:`,
          `        return "${m.value}";`,
        ]),
        "    }",
        "    return {};",
        "}",
        "",
      ]),
      `std::expected<${variant}, ParseError> ${parseFn}(std::string_view line) {`,
      `    if (!line.empty() && line.back() == '\\r') {`,
      "        line.remove_suffix(1);",
      "    }",
      "    if (line.empty()) {",
      '        return reject(true, "empty line");',
      "    }",
      "    const auto f = split(line);",
      "    const auto cmd = f.v[0];",
      received.map(parseBody),
      '    if (cmd == "HELLO") {',
      "        if (f.count < 2) {",
      '            return reject(false, "HELLO: missing the protocol version");',
      "        }",
      "        Hello m;",
      "        if (const auto* e = readInt(f.v[1], m.protocolVersion)) {",
      '            return badField(cmd, "protocolVersion", f.v[1], e);',
      "        }",
      "        if (f.count >= 3) {",
      "            m.modVersion.assign(f.v[2]);",
      "        }",
      "        return m;",
      "    }",
      "    return reject(true, std::format(\"unknown command '{}'\", cmd));",
      "}",
      "",
      "std::string encodeHello(std::string_view pluginVersion) {",
      `    std::string out = "HELLO\\t";`,
      "    appendInt(out, kVersion);",
      `    out.push_back('\\t');`,
      "    appendStr(out, pluginVersion);",
      "    out.push_back('\\n');",
      "    return out;",
      "}",
      "",
      `std::string encodeError(${protocol.errorCode.name} code, std::string_view message) {`,
      `    std::string out = "ERR\\t";`,
      "    out += toString(code);",
      `    out.push_back('\\t');`,
      "    appendStr(out, message);",
      `    out.push_back('\\n');`,
      "    return out;",
      "}",
      "",
      sent.map((m) => encoderDef(m, m.command, true)),
      mesh !== null && [
        "namespace mesh {",
        "",
        "std::expected<Message, ParseError> parse(std::string_view command) {",
        "    if (command.size() > kMaxLineBytes) {",
        '        return reject(false, "too long");',
        "    }",
        `    const auto tagEnd = command.find('\\t');`,
        "    if (command.substr(0, tagEnd) != kTag) {",
        '        return reject(true, "not a knoxspeak command");',
        "    }",
        "    if (tagEnd == std::string_view::npos) {",
        '        return reject(false, "missing the mesh version");',
        "    }",
        "    const auto rest = command.substr(tagEnd + 1);",
        `    const auto versionEnd = rest.find('\\t');`,
        "    const auto versionField = rest.substr(0, versionEnd);",
        "    int version = 0;",
        "    if (const auto* e = readInt(versionField, version)) {",
        '        return badField(kTag, "version", versionField, e);',
        "    }",
        "    if (version != kVersion) {",
        '        return reject(true, std::format("mesh version {}", version));',
        "    }",
        "    if (versionEnd == std::string_view::npos) {",
        '        return reject(false, "missing the command");',
        "    }",
        "    const auto f = split(rest.substr(versionEnd + 1));",
        "    const auto cmd = f.v[0];",
        meshMessages.map(parseBody),
        "    return reject(true, std::format(\"unknown mesh command '{}'\", cmd));",
        "}",
        "",
        meshMessages.map((m) =>
          encoderDef(m, `${mesh.tag}\\t${mesh.version}\\t${m.command}`, false),
        ),
        "} // namespace mesh",
        "",
      ],
      "std::string sanitizeField(std::string_view value) {",
      "    std::string out;",
      "    out.reserve(value.size());",
      "    appendStr(out, value);",
      "    return out;",
      "}",
      "",
      "std::optional<std::string> validUsername(std::string_view username) {",
      "    const auto trimmed = trimAscii(username);",
      "    if (checkUsername(trimmed) != nullptr) {",
      "        return std::nullopt;",
      "    }",
      "    return std::string(trimmed);",
      "}",
      "",
      "std::string normalizeName(std::string_view username) {",
      "    std::string out(trimAscii(username));",
      "    for (char& c : out) {",
      "        if (c >= 'A' && c <= 'Z') {",
      "            c = static_cast<char>(c - 'A' + 'a');",
      "        }",
      "    }",
      "    return out;",
      "}",
      "",
      `} // namespace ${ns}`,
    );

    files.set(header, hpp);
    files.set(source, cpp);
  },

  emitTests: ({ protocol, role, banner: b }, { namespace: ns }, files) => {
    const from = otherSide(role);
    const parseFn = `parse${fmt.upperFirst(from)}Message`;
    const mesh = role === "plugin" ? protocol.mesh : null;
    const meshPrefix = mesh === null ? "" : `${mesh.tag}\\t${mesh.version}\\t`;

    const checks = (m: MeshMessage, isMesh: boolean, encodes: boolean, parses: boolean): Line[] => {
      const q = isMesh ? "mesh::" : "";
      const prefix = (c: Check) =>
        isMesh && !(c.kind === "reject" && c.fullLine === true) ? meshPrefix : "";
      const newline = isMesh ? "" : "\\n";
      const title = (c: Check) => `${isMesh ? "mesh " : ""}${m.command} ${c.title}`;
      const parse = (c: Check) =>
        `auto r = ${q}${isMesh ? "parse" : parseFn}(${cppString(c.line, prefix(c))});`;

      const test = (c: Check): Line[] => {
        switch (c.kind) {
          case "encode": {
            const args = fieldValues(m.fields, c.data, cppLiteral).join(", ");
            const want = cppString(c.line, prefix(c), newline);
            return testCase(title(c), [`CHECK(${q}encode${m.name}(${args}) == ${want});`]);
          }

          case "parse":
            return testCase(title(c), [
              parse(c),
              "REQUIRE(r);",
              `REQUIRE(std::holds_alternative<${q}${m.name}>(*r));`,
              m.fields.length > 0 &&
                `CHECK(std::get<${q}${m.name}>(*r) == ${cppStruct(`${q}${m.name}`, m.fields, c.data)});`,
            ]);

          case "reject":
            return testCase(title(c), [
              parse(c),
              "REQUIRE_FALSE(r);",
              c.ignored !== undefined && `CHECK(r.error().ignored == ${c.ignored});`,
              c.reason !== undefined && `CHECK(r.error().reason == ${cppString(c.reason)});`,
            ]);
        }
      };

      return checksOf(m, { encodes, parses }).map(test);
    };

    const content = lines(
      b.map((it) => "// " + it),
      '#include "core/protocol_gen.hpp"',
      "",
      "#include <catch2/catch_test_macros.hpp>",
      "#include <string>",
      "#include <variant>",
      "#include <vector>",
      "",
      `using namespace ${ns};`,
      protocol.messages.map((m) => checks(m, false, m.from === role, m.from === from)),
      mesh?.messages.map((m) => checks(m, true, true, true)),
    );

    files.set("test_protocol_gen.cpp", content);
  },
});
