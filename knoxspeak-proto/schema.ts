import * as z from "zod";
import { fixed, fixed01, list, message, openEnum, record, username } from "#/dsl.ts";

export const VERSION = 2;
export const DEFAULT_PORT = 47_123;
export const MAX_LINE_BYTES = 4096;
export const USERNAME = { minLength: 2, maxLength: 32 };

export const MESH_TAG = "KNOXSPEAK";
export const MESH_VERSION = 2;

export const ERROR_CODE = openEnum("ErrorCode", {
  InvalidLine: "invalid_line",
});

// #region data records
const Walkie = record("Walkie", {
  freq: z.int32(),
  headphones: z.boolean(),
  volume: fixed({ min: 0, max: 1, decimals: 2 }),
});

const MicPickup = record("MicPickup", {
  freq: z.int32(),
  gain: fixed({ min: 0, max: 1, decimals: 1 }),
  muffle: fixed({ min: 0, max: 1, decimals: 1 }),
});
// #endregion

export const messages = {
  // #region game -> plugin
  Ping: message({
    command: "PING",
    from: "game",
    shape: { message: z.string() },
    tests: [
      { kind: "roundtrip", data: { message: "hello" } },
      { name: "missing message", kind: "parse-error", input: "PING" },
      // universal tests
      { name: "empty line", kind: "parse-error", input: "", ignored: true },
      { name: "unknown command", kind: "parse-error", input: "UNKNOWN\t1", ignored: true },
      { name: "case sensitive command", kind: "parse-error", input: "join\tLulu", ignored: true },
      {
        name: "trailing CR removed",
        kind: "parse-ok",
        input: "PING\thello\r",
        expected: { message: "hello" },
      },
      // string tests
      { name: "empty message", kind: "parse-ok", input: "PING\t", expected: { message: "" } },
      {
        name: "whitespace kept",
        kind: "parse-ok",
        input: "PING\t  hi  ",
        expected: { message: "  hi  " },
      },
      { name: "list separators", kind: "roundtrip", data: { message: "a:b;c" } },
      { name: "unicode", kind: "roundtrip", data: { message: "héllo wörld 😀" } },
      { name: "tab splits fields", kind: "parse-error", input: "PING\ta\tb" },
      {
        name: "tab and newlines become spaces",
        kind: "serialize-ok",
        input: { message: "a\tb\nc\rd" },
        expected: "PING\ta b c d",
      },
    ],
  }),
  Join: message({
    command: "JOIN",
    from: "game",
    shape: { username: username() },
    tests: [
      { kind: "roundtrip", data: { username: "Lulu" } },
      { name: "missing username", kind: "parse-error", input: "JOIN" },
      {
        name: "username whitespace trimmed",
        kind: "parse-ok",
        input: "JOIN\t    Lulu     ",
        expected: { username: "Lulu" },
      },
      {
        name: "username too long",
        kind: "parse-error",
        input: "JOIN\tradio seesaw definitely not a witcher",
      },
      { name: "non ascii username", kind: "roundtrip", data: { username: "Usêrnãmé" } },
      { name: "username contains newline", kind: "parse-error", input: "JOIN\tLu\nlu" },
      { name: "username contains carriage return", kind: "parse-error", input: "JOIN\tLu\rlu" },
      { name: "username too short", kind: "parse-error", input: "JOIN\tL" },
      { name: "username only whitespace", kind: "parse-error", input: "JOIN\t   " },
      {
        name: "username form feed and vertical tab trimmed",
        kind: "parse-ok",
        input: "JOIN\t\fLulu\v",
        expected: { username: "Lulu" },
      },
      { name: "username nbsp kept", kind: "roundtrip", data: { username: " Lulu" } },
      { name: "username 2 characters", kind: "roundtrip", data: { username: "Lu" } },
      { name: "username 32 characters", kind: "roundtrip", data: { username: "a".repeat(32) } },
      {
        name: "username length counts characters, not bytes",
        kind: "roundtrip",
        data: { username: "ж".repeat(32) },
      },
      {
        name: "username 33 non-ascii characters",
        kind: "parse-error",
        input: `JOIN\t${"ж".repeat(33)}`,
      },
      { name: "username emoji counts as 2", kind: "roundtrip", data: { username: "😀" } },
      {
        name: "username emoji over the limit",
        kind: "parse-error",
        input: `JOIN\t${"a".repeat(31)}😀`,
      },
      {
        name: "username tab and newlines become spaces",
        kind: "serialize-ok",
        input: { username: "Lu\tl\nu" },
        expected: "JOIN\tLu l u",
      },
    ],
  }),
  Part: message({
    command: "PART",
    from: "game",
    shape: {},
    tests: [{ kind: "roundtrip", data: {} }],
  }),
  FrameBegin: message({
    command: "FRAME",
    from: "game",
    shape: { seq: z.uint32() },
    tests: [
      { name: "0", kind: "roundtrip", data: { seq: 0 } },
      { name: "1993", kind: "roundtrip", data: { seq: 1993 } },
      { name: "max", kind: "roundtrip", data: { seq: 4_294_967_295 } },
      { name: "missing sequence id", kind: "parse-error", input: "FRAME" },
      { name: "negative sequence id", kind: "parse-error", input: "FRAME\t-1993" },
      { name: "decimal sequence id", kind: "parse-error", input: "FRAME\t0.1" },
      // u32
      { name: "leading zeros", kind: "parse-ok", input: "FRAME\t007", expected: { seq: 7 } },
      { name: "overflow", kind: "parse-error", input: "FRAME\t4294967296" },
      { name: "empty", kind: "parse-error", input: "FRAME\t" },
      { name: "plus sign", kind: "parse-error", input: "FRAME\t+5" },
      { name: "negative zero", kind: "parse-error", input: "FRAME\t-0" },
      { name: "leading space", kind: "parse-error", input: "FRAME\t 5" },
      { name: "trailing space", kind: "parse-error", input: "FRAME\t5 " },
      { name: "hex", kind: "parse-error", input: "FRAME\t0x10" },
      { name: "exponent", kind: "parse-error", input: "FRAME\t1e3" },
    ],
  }),
  Voice: message({
    command: "VOX",
    from: "game",
    shape: {
      username: username(),
      gain: fixed01(),
      muffle: fixed01(),
      pan: fixed({ min: -1, max: 1, decimals: 3 }),
    },
    tests: [
      { kind: "roundtrip", data: { username: "Doc Armstrong", gain: 1, muffle: 0.2, pan: -0.445 } },
      // fixed point: parse
      {
        name: "out of range clamped",
        kind: "parse-ok",
        input: "VOX\tSabina\t2\t-1\t-7",
        expected: { username: "Sabina", gain: 1, muffle: 0, pan: -1 },
      },
      {
        name: "integer and bare fraction forms",
        kind: "parse-ok",
        input: "VOX\tSabina\t1\t.5\t-.5",
        expected: { username: "Sabina", gain: 1, muffle: 0.5, pan: -0.5 },
      },
      {
        name: "trailing point",
        kind: "parse-ok",
        input: "VOX\tSabina\t0.\t1.\t-1.",
        expected: { username: "Sabina", gain: 0, muffle: 1, pan: -1 },
      },
      {
        name: "more decimals than the wire",
        kind: "parse-ok",
        input: "VOX\tSabina\t0.0625\t0.03125\t-0.0078125",
        expected: { username: "Sabina", gain: 0.0625, muffle: 0.03125, pan: -0.0078125 },
      },
      { name: "fixed empty", kind: "parse-error", input: "VOX\tSabina\t\t0\t0" },
      { name: "fixed lone minus", kind: "parse-error", input: "VOX\tSabina\t-\t0\t0" },
      { name: "fixed lone point", kind: "parse-error", input: "VOX\tSabina\t.\t0\t0" },
      { name: "fixed minus point", kind: "parse-error", input: "VOX\tSabina\t0\t0\t-." },
      { name: "fixed two points", kind: "parse-error", input: "VOX\tSabina\t0.1.2\t0\t0" },
      { name: "fixed comma", kind: "parse-error", input: "VOX\tSabina\t0,5\t0\t0" },
      { name: "fixed exponent", kind: "parse-error", input: "VOX\tSabina\t1e-3\t0\t0" },
      { name: "fixed plus sign", kind: "parse-error", input: "VOX\tSabina\t+0.5\t0\t0" },
      { name: "fixed double minus", kind: "parse-error", input: "VOX\tSabina\t0\t0\t--0.5" },
      { name: "fixed leading space", kind: "parse-error", input: "VOX\tSabina\t 0.5\t0\t0" },
      { name: "fixed trailing space", kind: "parse-error", input: "VOX\tSabina\t0.5 \t0\t0" },
      { name: "fixed nan", kind: "parse-error", input: "VOX\tSabina\tnan\t0\t0" },
      { name: "fixed inf", kind: "parse-error", input: "VOX\tSabina\tinf\t0\t0" },
      // fixed point: serialize
      {
        name: "rounds to nearest",
        kind: "serialize-ok",
        input: { username: "Tulip", gain: 0.1234, muffle: 0.1236, pan: -0.1236 },
        expected: "VOX\tTulip\t0.123\t0.124\t-0.124",
      },
      {
        name: "pads decimals",
        kind: "serialize-ok",
        input: { username: "Tulip", gain: 0, muffle: 0.05, pan: -0.005 },
        expected: "VOX\tTulip\t0.000\t0.050\t-0.005",
      },
      {
        name: "whole numbers",
        kind: "serialize-ok",
        input: { username: "Tulip", gain: 1, muffle: 0, pan: -1 },
        expected: "VOX\tTulip\t1.000\t0.000\t-1.000",
      },
      {
        name: "tiny negative has no minus",
        kind: "serialize-ok",
        input: { username: "Tulip", gain: 0, muffle: 0, pan: -0.0004 },
        expected: "VOX\tTulip\t0.000\t0.000\t0.000",
      },
    ],
  }),
  RadioVoice: message({
    command: "RVOX",
    from: "game",
    shape: {
      username: username(),
      gain: fixed01(),
      muffle: fixed01(),
      pan: fixed({ min: -1, max: 1, decimals: 3 }),
      quality: fixed01(),
      pickupMuffle: fixed01(),
    },
    tests: [
      {
        kind: "roundtrip",
        data: {
          username: "R10TGRRL J4N3",
          gain: 0.8,
          muffle: 0.2,
          pan: -0,
          quality: 0.755,
          pickupMuffle: 0,
        },
      },
    ],
  }),
  FrameEnd: message({
    command: "ENDFRAME",
    from: "game",
    shape: { seq: z.uint32() },
    tests: [{ kind: "roundtrip", data: { seq: 69_420 } }],
  }),
  SetMicMuted: message({
    command: "MUTE",
    from: "game",
    shape: { muted: z.boolean() },
    tests: [
      { name: "true", kind: "roundtrip", data: { muted: true } },
      { name: "false", kind: "roundtrip", data: { muted: false } },
      { name: "invalid bool (2)", kind: "parse-error", input: "MUTE\t2" },
      { name: "invalid bool (-1)", kind: "parse-error", input: "MUTE\t-1" },
      { name: "invalid bool (01)", kind: "parse-error", input: "MUTE\t01" },
      { name: "invalid bool (true)", kind: "parse-error", input: "MUTE\ttrue" },
    ],
  }),
  Setting: message({
    command: "SET",
    from: "game",
    shape: {
      key: openEnum("SettingKey", {
        Silenced: "silenced",
        ServerLacksMod: "no_mod",
        RadioFilter: "r_filter",
        RadioStatic: "r_static",
      }),
      value: z.boolean(),
    },
  }),
  Carry: message({
    command: "CARRY",
    from: "game",
    shape: { walkies: list(Walkie), pickups: list(MicPickup) },
    tests: [
      // i32
      {
        name: "i32 limits",
        kind: "roundtrip",
        data: {
          walkies: [
            { freq: -2_147_483_648, headphones: false, volume: 0 },
            { freq: 2_147_483_647, headphones: true, volume: 1 },
          ],
          pickups: [{ freq: -1, gain: 0.5, muffle: 0 }],
        },
      },
      {
        name: "i32 negative zero and leading zeros",
        kind: "parse-ok",
        input: "CARRY\t-0:0:0.5;007:0:0.5\t",
        expected: {
          walkies: [
            { freq: 0, headphones: false, volume: 0.5 },
            { freq: 7, headphones: false, volume: 0.5 },
          ],
          pickups: [],
        },
      },
      { name: "i32 overflow", kind: "parse-error", input: "CARRY\t2147483648:0:0.5\t" },
      { name: "i32 underflow", kind: "parse-error", input: "CARRY\t-2147483649:0:0.5\t" },
      { name: "i32 empty", kind: "parse-error", input: "CARRY\t:0:0.5\t" },
      { name: "i32 plus sign", kind: "parse-error", input: "CARRY\t+5:0:0.5\t" },
      { name: "i32 lone minus", kind: "parse-error", input: "CARRY\t-:0:0.5\t" },
      { name: "i32 decimal", kind: "parse-error", input: "CARRY\t1.5:0:0.5\t" },
      { name: "i32 leading space", kind: "parse-error", input: "CARRY\t 5:0:0.5\t" },
      // fixed point
      {
        name: "fixed clamped in a record",
        kind: "parse-ok",
        input: "CARRY\t1:0:5\t1:-1:2",
        expected: {
          walkies: [{ freq: 1, headphones: false, volume: 1 }],
          pickups: [{ freq: 1, gain: 0, muffle: 1 }],
        },
      },
      { name: "fixed invalid in a record", kind: "parse-error", input: "CARRY\t1:0:x\t" },
    ],
  }),
  // #endregion

  // #region plugin -> game
  Pong: message({
    command: "PONG",
    from: "plugin",
    shape: { message: z.string() },
    tests: [
      { kind: "roundtrip", data: { message: "hello" } },
      { name: "missing message", kind: "parse-error", input: "PONG" },
      // universal tests
      { name: "empty line", kind: "parse-error", input: "", ignored: true },
      { name: "unknown command", kind: "parse-error", input: "UNKNOWN\t1", ignored: true },
      { name: "case sensitive command", kind: "parse-error", input: "pong\thello", ignored: true },
      {
        name: "trailing CR removed",
        kind: "parse-ok",
        input: "PONG\thello\r",
        expected: { message: "hello" },
      },
      // string tests
      { name: "empty message", kind: "parse-ok", input: "PONG\t", expected: { message: "" } },
      {
        name: "whitespace kept",
        kind: "parse-ok",
        input: "PONG\t  hi  ",
        expected: { message: "  hi  " },
      },
      { name: "list separators", kind: "roundtrip", data: { message: "a:b;c" } },
      { name: "unicode", kind: "roundtrip", data: { message: "héllo wörld 😀" } },
      { name: "tab splits fields", kind: "parse-error", input: "PONG\ta\tb" },
      {
        name: "tab and newlines become spaces",
        kind: "serialize-ok",
        input: { message: "a\tb\nc\rd" },
        expected: "PONG\ta b c d",
      },
    ],
  }),
  TsStatus: message({
    command: "TS",
    from: "plugin",
    shape: { connected: z.boolean() },
    tests: [
      { kind: "roundtrip", data: { connected: true } },
      { name: "invalid bool", kind: "parse-error", input: "TS\t2" },
    ],
  }),
  Talk: message({
    command: "TALK",
    from: "plugin",
    shape: {
      username: username(),
      talking: z.boolean(),
    },
    tests: [
      { kind: "roundtrip", data: { username: "Winnie Marshall", talking: true } },
      {
        name: "username whitespace trimmed",
        kind: "parse-ok",
        input: "TALK\t    Rebecca Serrano     \t0",
        expected: { username: "Rebecca Serrano", talking: false },
      },
      {
        name: "username too long",
        kind: "parse-error",
        input: "TALK\tradio seesaw definitely not a witcher\t0",
      },
      {
        name: "non ascii username",
        kind: "roundtrip",
        data: { username: "Usêrnãmé", talking: false },
      },
      { name: "username contains newline", kind: "parse-error", input: "TALK\tLu\nlu\t0" },
      {
        name: "username contains carriage return",
        kind: "parse-error",
        input: "TALK\tLu\rlu\t0",
      },
      { name: "username too short", kind: "parse-error", input: "TALK\tL\t0" },
      { name: "username only whitespace", kind: "parse-error", input: "TALK\t   \t0" },
      {
        name: "username form feed and vertical tab trimmed",
        kind: "parse-ok",
        input: "TALK\t\fLulu\v\t1",
        expected: { username: "Lulu", talking: true },
      },
      {
        name: "username nbsp kept",
        kind: "roundtrip",
        data: { username: " Lulu", talking: true },
      },
      { name: "username 2 characters", kind: "roundtrip", data: { username: "Lu", talking: true } },
      {
        name: "username 32 characters",
        kind: "roundtrip",
        data: { username: "a".repeat(32), talking: true },
      },
      {
        name: "username length counts characters, not bytes",
        kind: "roundtrip",
        data: { username: "ж".repeat(32), talking: true },
      },
      {
        name: "username 33 non-ascii characters",
        kind: "parse-error",
        input: `TALK\t${"ж".repeat(33)}\t1`,
      },
      {
        name: "username emoji counts as 2",
        kind: "roundtrip",
        data: { username: "😀", talking: true },
      },
      {
        name: "username emoji over the limit",
        kind: "parse-error",
        input: `TALK\t${"a".repeat(31)}😀\t1`,
      },
      {
        name: "username tab and newlines become spaces",
        kind: "serialize-ok",
        input: { username: "Lu\tl\nu", talking: true },
        expected: "TALK\tLu l u\t1",
      },
    ],
  }),
  Mic: message({
    command: "MIC",
    from: "plugin",
    shape: { muted: z.boolean() },
    tests: [
      { name: "true", kind: "roundtrip", data: { muted: true } },
      { name: "false", kind: "roundtrip", data: { muted: false } },
      { name: "invalid bool (2)", kind: "parse-error", input: "MIC\t2" },
      { name: "invalid bool (-1)", kind: "parse-error", input: "MIC\t-1" },
      { name: "invalid bool (01)", kind: "parse-error", input: "MIC\t01" },
      { name: "invalid bool (true)", kind: "parse-error", input: "MIC\ttrue" },
    ],
  }),
  PeerCarry: message({
    command: "PEERCARRY",
    from: "plugin",
    shape: {
      username: username(),
      walkies: list(Walkie),
      pickups: list(MicPickup),
    },
    tests: [
      // i32
      {
        name: "i32 limits",
        kind: "roundtrip",
        data: {
          username: "A.T.",
          walkies: [
            { freq: -2_147_483_648, headphones: false, volume: 0 },
            { freq: 2_147_483_647, headphones: true, volume: 1 },
          ],
          pickups: [{ freq: -1, gain: 0.5, muffle: 0 }],
        },
      },
      {
        name: "i32 negative zero and leading zeros",
        kind: "parse-ok",
        input: "PEERCARRY\tA.T.\t-0:0:0.5;007:0:0.5\t",
        expected: {
          username: "A.T.",
          walkies: [
            { freq: 0, headphones: false, volume: 0.5 },
            { freq: 7, headphones: false, volume: 0.5 },
          ],
          pickups: [],
        },
      },
      { name: "i32 overflow", kind: "parse-error", input: "PEERCARRY\tA.T.\t2147483648:0:0.5\t" },
      { name: "i32 underflow", kind: "parse-error", input: "PEERCARRY\tA.T.\t-2147483649:0:0.5\t" },
      { name: "i32 empty", kind: "parse-error", input: "PEERCARRY\tA.T.\t:0:0.5\t" },
      { name: "i32 plus sign", kind: "parse-error", input: "PEERCARRY\tA.T.\t+5:0:0.5\t" },
      { name: "i32 lone minus", kind: "parse-error", input: "PEERCARRY\tA.T.\t-:0:0.5\t" },
      { name: "i32 decimal", kind: "parse-error", input: "PEERCARRY\tA.T.\t1.5:0:0.5\t" },
      { name: "i32 leading space", kind: "parse-error", input: "PEERCARRY\tA.T.\t 5:0:0.5\t" },
      // fixed point: parse
      {
        name: "fixed clamped in a record",
        kind: "parse-ok",
        input: "PEERCARRY\tMario\t1:0:5\t1:-1:2",
        expected: {
          username: "Mario",
          walkies: [{ freq: 1, headphones: false, volume: 1 }],
          pickups: [{ freq: 1, gain: 0, muffle: 1 }],
        },
      },
      {
        name: "fixed forms",
        kind: "parse-ok",
        input: "PEERCARRY\tMario\t1:0:1;2:0:.5;3:0:0.;4:0:0.0625\t",
        expected: {
          username: "Mario",
          walkies: [
            { freq: 1, headphones: false, volume: 1 },
            { freq: 2, headphones: false, volume: 0.5 },
            { freq: 3, headphones: false, volume: 0 },
            { freq: 4, headphones: false, volume: 0.0625 },
          ],
          pickups: [],
        },
      },
      { name: "fixed empty", kind: "parse-error", input: "PEERCARRY\tMario\t1:0:\t" },
      { name: "fixed lone minus", kind: "parse-error", input: "PEERCARRY\tMario\t1:0:-\t" },
      { name: "fixed lone point", kind: "parse-error", input: "PEERCARRY\tMario\t1:0:.\t" },
      { name: "fixed two points", kind: "parse-error", input: "PEERCARRY\tMario\t1:0:0.1.2\t" },
      { name: "fixed comma", kind: "parse-error", input: "PEERCARRY\tMario\t1:0:0,5\t" },
      { name: "fixed exponent", kind: "parse-error", input: "PEERCARRY\tMario\t1:0:1e-3\t" },
      { name: "fixed plus sign", kind: "parse-error", input: "PEERCARRY\tMario\t1:0:+0.5\t" },
      { name: "fixed nan", kind: "parse-error", input: "PEERCARRY\tMario\t1:0:NaN\t" },
      { name: "fixed infinity", kind: "parse-error", input: "PEERCARRY\tMario\t1:0:Infinity\t" },
      // fixed point
      {
        name: "fixed rounds and pads",
        kind: "serialize-ok",
        input: {
          username: "Happy Jillian",
          walkies: [
            { freq: 1, headphones: false, volume: 0.054 },
            { freq: 2, headphones: false, volume: 0.056 },
          ],
          pickups: [{ freq: 3, gain: 0.04, muffle: 0.06 }],
        },
        expected: "PEERCARRY\tHappy Jillian\t1:0:0.05;2:0:0.06\t3:0.0:0.1",
      },
    ],
  }),
  // #endregion
} satisfies Record<string, z.ZodObject>;

// #region plugin <-> plugin mesh
export const mesh = {
  Announce: message({
    command: "ANNOUNCE",
    from: "mesh",
    shape: { username: username() },
    tests: [
      { kind: "roundtrip", data: { username: "Scarlet Manteau" } },
      { name: "missing username", kind: "parse-error", input: "ANNOUNCE", ignored: false },
      { name: "username too short", kind: "parse-error", input: "ANNOUNCE\tB", ignored: false },
      {
        name: "username too long",
        kind: "parse-error",
        input: `ANNOUNCE\t${"a".repeat(33)}`,
        ignored: false,
      },
      { name: "unknown command", kind: "parse-error", input: "WAT", ignored: true },
      { name: "empty line", kind: "parse-error", input: "", fullLine: true, ignored: true },
      {
        name: "foreign tag",
        kind: "parse-error",
        input: "TFAR\t1\tANNOUNCE\tBuilder",
        fullLine: true,
        ignored: true,
      },
      {
        name: "other mesh version",
        kind: "parse-error",
        input: `${MESH_TAG}\t${MESH_VERSION + 1}\tANNOUNCE\tBuilder`,
        fullLine: true,
        ignored: true,
      },
      {
        name: "invalid mesh version",
        kind: "parse-error",
        input: `${MESH_TAG}\tx\tANNOUNCE\tBuilder`,
        fullLine: true,
        ignored: false,
      },
      {
        name: "missing command",
        kind: "parse-error",
        input: `${MESH_TAG}\t${MESH_VERSION}`,
        fullLine: true,
        ignored: false,
      },
    ],
  }),
  Idle: message({
    command: "IDLE",
    from: "mesh",
    shape: {},
    tests: [{ kind: "roundtrip", data: {} }],
  }),
  Leave: message({
    command: "LEAVE",
    from: "mesh",
    shape: {},
    tests: [{ kind: "roundtrip", data: {} }],
  }),
  Query: message({
    command: "QUERY",
    from: "mesh",
    shape: {},
    tests: [{ kind: "roundtrip", data: {} }],
  }),
  Carry: message({
    command: "CARRY",
    from: "mesh",
    shape: { walkies: list(Walkie), pickups: list(MicPickup) },
    tests: [
      {
        kind: "roundtrip",
        data: {
          walkies: [
            { freq: 1, headphones: false, volume: 0.25 },
            { freq: 2, headphones: true, volume: 1 },
          ],
          pickups: [{ freq: 3, gain: 0.5, muffle: 0.2 }],
        },
      },
      { name: "missing pickups", kind: "parse-error", input: "CARRY\t1:0:0.25", ignored: false },
      { name: "too many fields", kind: "parse-error", input: "CARRY\t\t\tx", ignored: false },
      { name: "walkie missing a part", kind: "parse-error", input: "CARRY\t1:0\t", ignored: false },
      {
        name: "walkie extra part",
        kind: "parse-error",
        input: "CARRY\t1:0:0.25:9\t",
        ignored: false,
      },
      { name: "invalid i32", kind: "parse-error", input: "CARRY\tx:0:0.25\t", ignored: false },
      { name: "invalid bool", kind: "parse-error", input: "CARRY\t1:2:0.25\t", ignored: false },
      { name: "invalid fixed", kind: "parse-error", input: "CARRY\t1:0:x\t", ignored: false },
      {
        name: "trailing separator",
        kind: "parse-error",
        input: "CARRY\t1:0:0.25;\t",
        ignored: false,
      },
      {
        name: "empty item",
        kind: "parse-error",
        input: "CARRY\t1:0:0.25;;2:0:0.5\t",
        ignored: false,
      },
      { name: "invalid pickup", kind: "parse-error", input: "CARRY\t\t3:0.5", ignored: false },
    ],
  }),
} satisfies Record<string, z.ZodObject>;
// #endregion
