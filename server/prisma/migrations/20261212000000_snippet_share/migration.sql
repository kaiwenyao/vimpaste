-- CreateTable
CREATE TABLE "SnippetShare" (
    "snippetId" UUID NOT NULL,
    "token" TEXT NOT NULL,
    "passwordHash" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "title" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "kind" "SnippetKind" NOT NULL,
    "langId" TEXT NOT NULL,

    CONSTRAINT "SnippetShare_pkey" PRIMARY KEY ("snippetId")
);

-- CreateIndex
CREATE UNIQUE INDEX "SnippetShare_token_key" ON "SnippetShare"("token");

-- AddForeignKey
ALTER TABLE "SnippetShare" ADD CONSTRAINT "SnippetShare_snippetId_fkey" FOREIGN KEY ("snippetId") REFERENCES "Snippet"("id") ON DELETE CASCADE ON UPDATE CASCADE;
