import { z } from "zod";

export const classicIdSchema = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/, "必须使用最长 64 位的小写 ASCII ID");
export const classicSlugSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/, "slug 只能使用小写字母、数字和连字符");
export const classicVarKeySchema = z.string().regex(/^[A-Za-z0-9_.-]{1,64}$/, "变量键最长 64 位，只能包含字母、数字、点、下划线和连字符");
export const classicMediaIdSchema = z.string().regex(/^[a-z0-9][a-z0-9._/-]{0,199}$/, "media-id 必须是安全的包内相对标识")
  .refine((value) => !value.split("/").some((part) => !part || part === "." || part === ".."), "media-id 不得包含空路径段、. 或 ..");
export const classicLangSchema = z.enum(["javascript", "python", "cpp", "shell", "java"]);
export const classicPrimitiveSchema = z.union([
  z.string().max(500),
  z.number().finite().min(-1_000_000_000).max(1_000_000_000),
  z.boolean(),
  z.null(),
]);
export const classicVariablesSchema = z.record(classicVarKeySchema, classicPrimitiveSchema)
  .refine((value) => Object.keys(value).length <= 64, "最多声明 64 个变量");
export const classicDateTimeSchema = z.iso.datetime({ offset: true });
export const classicSemverSchema = z.string().regex(/^\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?$/, "version 必须是 semver");

export function uniqueItems<T>(values: T[]): boolean {
  return new Set(values).size === values.length;
}

export type ClassicId = z.infer<typeof classicIdSchema>;
export type ClassicSlug = z.infer<typeof classicSlugSchema>;
export type ClassicLang = z.infer<typeof classicLangSchema>;
export type ClassicPrimitive = z.infer<typeof classicPrimitiveSchema>;
export type ClassicVariables = z.infer<typeof classicVariablesSchema>;
