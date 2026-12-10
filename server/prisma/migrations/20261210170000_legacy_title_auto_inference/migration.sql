-- 历史行的 false 无法区分「未记录标记」与「用户明确命名」。改为 NULL 后由前端按
-- 「标题 === 第一条非空行」推断；新行仍由应用显式写入 Boolean，默认 false。
ALTER TABLE "Snippet" ALTER COLUMN "titleAuto" DROP NOT NULL;
UPDATE "Snippet" SET "titleAuto" = NULL WHERE "titleAuto" = false;
ALTER TABLE "Snippet" ALTER COLUMN "titleAuto" SET DEFAULT false;
