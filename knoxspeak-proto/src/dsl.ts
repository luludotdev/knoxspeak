import * as z from "zod";

export type Side = "game" | "plugin";
export const otherSide = (side: Side): Side => (side === "game" ? "plugin" : "game");

export const fixed = (opts: {
  readonly min: number;
  readonly max: number;
  readonly decimals: number;
  readonly description?: string | undefined;
}) => {
  const { min, max, ...meta } = opts;
  return z.number().min(min).max(max).meta(meta);
};

export const fixed01 = (description?: string) => {
  return fixed({ min: 0, max: 1, decimals: 3, description });
};

export const message = <Shape extends z.ZodRawShape>(opts: {
  readonly command: string;
  readonly from: Side | "mesh";
  readonly description?: string;
  readonly shape: Shape;
  readonly tests?: readonly Test<Shape>[] | undefined;
}) => {
  const { shape, from, ...meta } = opts;
  const isMesh = from === "mesh";
  return z.strictObject(shape).meta({
    ...meta,
    from: isMesh ? undefined : from,
    mesh: isMesh ? true : undefined,
  });
};

export const openEnum = <const T extends Readonly<Record<string, string>>>(
  name: string,
  values: T,
) => z.enum(values).meta({ name, open: true });

export const list = <T extends z.ZodType>(item: T) => z.array(item);
export const record = <Shape extends z.ZodRawShape>(name: string, shape: Shape) => {
  return z.strictObject(shape).meta({ name, record: true });
};

export const username = () => z.string().meta({ username: true });

export type TestData<Shape extends z.ZodRawShape> = z.output<z.ZodObject<Shape, z.core.$strict>>;
export type Test<Shape extends z.ZodRawShape> = (
  | {
      readonly kind: "roundtrip";
      readonly data: TestData<Shape>;
      readonly wire?: string | undefined;
    }
  | { readonly kind: "parse-ok"; readonly input: string; readonly expected: TestData<Shape> }
  | { readonly kind: "serialize-ok"; readonly input: TestData<Shape>; readonly expected: string }
  | {
      readonly kind: "parse-error";
      readonly input: string;
      readonly ignored?: boolean | undefined;
      readonly reason?: string | undefined;
      readonly fullLine?: boolean | undefined;
    }
) & { readonly name?: string | undefined };
