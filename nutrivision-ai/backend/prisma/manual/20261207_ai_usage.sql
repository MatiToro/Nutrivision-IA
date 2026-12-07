-- Medición del consumo real de la IA (7/12/2026): una fila por llamada a Gemini.
--
-- NO destructivo: solo agrega una tabla nueva. Se puede correr más de una vez.
-- Aplicar ANTES de subir el backend nuevo:
--   npx prisma db execute --file prisma/manual/20261207_ai_usage.sql --schema prisma/schema.prisma
--   npx prisma generate

CREATE TABLE IF NOT EXISTS "AiUsage" (
  "id"             TEXT             NOT NULL,
  "createdAt"      TIMESTAMP(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "operation"      TEXT             NOT NULL,
  "model"          TEXT             NOT NULL,
  "modelVersion"   TEXT,
  "promptTokens"   INTEGER          NOT NULL,
  "outputTokens"   INTEGER          NOT NULL,
  "thoughtsTokens" INTEGER          NOT NULL DEFAULT 0,
  "totalTokens"    INTEGER          NOT NULL,
  "costUsd"        DOUBLE PRECISION,
  CONSTRAINT "AiUsage_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "AiUsage_createdAt_idx" ON "AiUsage"("createdAt");
