-- 持久化「标题由正文首行自动生成」标记；历史行默认 false，前端仍可按首行推断。
ALTER TABLE "Snippet" ADD COLUMN "titleAuto" BOOLEAN NOT NULL DEFAULT false;
