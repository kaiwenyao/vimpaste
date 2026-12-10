/**
 * 请求体 zod schema（plan-v2-accounts.md §6）。
 * 校验失败返回 400 VALIDATION_FAILED，且错误详情只含字段路径，不回显原始输入。
 */
import { z } from 'zod'

export const SNIPPET_KINDS = ['command', 'prompt'] as const
export type SnippetKind = (typeof SNIPPET_KINDS)[number]

/** langId 由前端 isLangId() 白名单校验后写入；服务端只约束安全字符集 */
export const langIdSchema = z
  .string()
  .regex(/^[a-z][a-z0-9_-]{0,31}$/, 'langId 格式非法')
  .default('plaintext')

export const tagSchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  // 控制字符用码点判断（避免 no-control-regex 的字面控制字符正则）
  .refine((v) => ![...v].some((ch) => ch.charCodeAt(0) < 0x20), 'tag 不能含控制字符')

/** 备注上限（与前端 SNIPPET_NOTE_MAX_CHARS 对齐） */
export const SNIPPET_NOTE_MAX = 2000

const noteSchema = z.string().max(SNIPPET_NOTE_MAX)

function makeSnippetFieldsSchema(maxContentChars: number) {
  return z.object({
    id: z.string().uuid(),
    kind: z.enum(SNIPPET_KINDS),
    title: z.string().min(1).max(200),
    titleAuto: z.boolean().default(false),
    content: z.string().min(1).max(maxContentChars),
    /** 省略 ≠ null：旧版客户端不带此字段时更新不得清空已有备注；null 才是显式删除 */
    note: noteSchema.nullable().optional(),
    langId: langIdSchema,
    pinned: z.boolean().default(false),
    usageCount: z.number().int().min(0).max(10_000_000).default(0),
    /** epoch ms；null 表示从未使用 */
    lastUsedAt: z.number().int().nullable().default(null),
    collectionId: z.number().int().positive().nullable().default(null),
    tags: z.array(tagSchema).max(20).default([]),
  })
}

/** 直接创建：旧客户端的时间字段仍被接受但完全忽略，createdAt/updatedAt 由服务端生成。 */
export function makeSnippetCreateSchema(maxContentChars: number) {
  return makeSnippetFieldsSchema(maxContentChars).extend({
    createdAt: z.number().int().optional(),
    updatedAt: z.number().int().optional(),
  })
}

export type SnippetCreate = z.output<ReturnType<typeof makeSnippetCreateSchema>>

/** 旧 /sync 负载：保留 v2 的客户端时间戳语义，Phase 4 才下线。 */
export function makeSnippetPayloadSchema(maxContentChars: number) {
  return makeSnippetFieldsSchema(maxContentChars).extend({
    /** 客户端时间戳（epoch ms）：表达「另一台机器上离线改的」，服务端钳制后入库 */
    createdAt: z.number().int(),
    updatedAt: z.number().int(),
  })
}

export type SnippetPayload = z.output<ReturnType<typeof makeSnippetPayloadSchema>>

/** PATCH /snippets/:id：字段可选，baseUpdatedAt 必带且必须与当前服务端版本完全相等。 */
export function makeSnippetPatchSchema(maxContentChars: number) {
  return z.object({
    title: z.string().min(1).max(200).optional(),
    titleAuto: z.boolean().optional(),
    content: z.string().min(1).max(maxContentChars).optional(),
    note: noteSchema.nullable().optional(),
    langId: langIdSchema.optional(),
    kind: z.enum(SNIPPET_KINDS).optional(),
    pinned: z.boolean().optional(),
    collectionId: z.number().int().positive().nullable().optional(),
    tags: z.array(tagSchema).max(20).optional(),
    baseUpdatedAt: z.number().int(),
  })
}

export type SnippetPatch = z.output<ReturnType<typeof makeSnippetPatchSchema>>

/** JSON 导入与旧数据迁移：只保留客户端 createdAt，updatedAt 一律由服务端生成。 */
export function makeSnippetBatchSchema(maxContentChars: number) {
  return z.object({
    items: z
      .array(
        makeSnippetFieldsSchema(maxContentChars).extend({
          createdAt: z.number().int().optional(),
          updatedAt: z.number().int().optional(),
        }),
      )
      .max(500),
  })
}

export type SnippetBatch = z.output<ReturnType<typeof makeSnippetBatchSchema>>

export const syncSchema = (maxContentChars: number) =>
  z.object({
    since: z.number().int().min(0).default(0),
    changes: z.array(makeSnippetPayloadSchema(maxContentChars)).max(500).default([]),
  })

export const collectionCreateSchema = z.object({
  name: z.string().trim().min(1).max(64),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .default('#c96442'),
  order: z.number().int().min(0).max(10_000).default(0),
})

export const collectionPatchSchema = z.object({
  name: z.string().trim().min(1).max(64).optional(),
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional(),
  order: z.number().int().min(0).max(10_000).optional(),
})

/** 会话查询参数 */
export const snippetQuerySchema = z.object({
  kind: z.enum(SNIPPET_KINDS).optional(),
  q: z.string().trim().max(200).optional(),
  collectionId: z.coerce.number().int().positive().optional(),
  tag: z.string().trim().max(64).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
  /** keyset 游标：base64url("<updatedAt>:<id>") */
  cursor: z.string().max(256).optional(),
})
