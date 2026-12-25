-- منع تكرار الدفعة عند إعادة إرسال نفس الطلب.
--
-- A customer or supplier payment had no key to recognise a repeated request:
-- a double click, or a request the browser retried after a dropped connection,
-- recorded the payment twice — the debt moved twice and two treasury vouchers
-- were posted. Every other money document already carries this key.
--
-- Nullable on purpose: the rows written before this migration keep NULL, and
-- Postgres treats NULLs as distinct, so the unique index does not collide on
-- them. The application only sets it for new saves.

ALTER TABLE "CustomerPayment" ADD COLUMN "clientRequestId" TEXT;
ALTER TABLE "SupplierPayment" ADD COLUMN "clientRequestId" TEXT;

CREATE UNIQUE INDEX "CustomerPayment_companyId_clientRequestId_key"
  ON "CustomerPayment"("companyId", "clientRequestId");
CREATE UNIQUE INDEX "SupplierPayment_companyId_clientRequestId_key"
  ON "SupplierPayment"("companyId", "clientRequestId");
