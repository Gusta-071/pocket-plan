-- RN-19a: número do lançamento, sequencial por usuário.
ALTER TABLE "User" ADD COLUMN "lastEntryNumber" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "Entry" ADD COLUMN "number" INTEGER;

-- Os lançamentos que já existem recebem números na ordem em que foram criados.
UPDATE "Entry" AS e
SET "number" = n.rn
FROM (SELECT "id", ROW_NUMBER() OVER (PARTITION BY "userId" ORDER BY "id") AS rn FROM "Entry") AS n
WHERE e."id" = n."id";

UPDATE "User" AS u
SET "lastEntryNumber" = COALESCE((SELECT MAX(e."number") FROM "Entry" AS e WHERE e."userId" = u."id"), 0);

ALTER TABLE "Entry" ALTER COLUMN "number" SET NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "Entry_userId_number_key" ON "Entry"("userId", "number");

-- RN-25c: repetições agrupadas, para a exclusão em grupo (RN-25).
CREATE TABLE "Series" (
    "id" SERIAL NOT NULL,
    "userId" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Series_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "Entry" ADD COLUMN "seriesId" INTEGER;

-- CreateIndex
CREATE INDEX "Series_userId_idx" ON "Series"("userId");

-- CreateIndex
CREATE INDEX "Entry_seriesId_idx" ON "Entry"("seriesId");

-- AddForeignKey
ALTER TABLE "Entry" ADD CONSTRAINT "Entry_seriesId_fkey" FOREIGN KEY ("seriesId") REFERENCES "Series"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Series" ADD CONSTRAINT "Series_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
