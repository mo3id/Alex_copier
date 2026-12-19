-- An expected refusal and a real fault were both landing in the same list, so a
-- guard that answered "no" looked like a broken server. The kind separates them:
-- FAULT is an error that escaped a route, REFUSAL is a business answer the route
-- handled on purpose.
ALTER TABLE "ErrorReport" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'FAULT';

CREATE INDEX "ErrorReport_kind_createdAt_idx" ON "ErrorReport"("kind", "createdAt");
