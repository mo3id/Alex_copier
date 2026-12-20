-- A contract collection did not carry the customer, so it could not appear on
-- their statement. Existing collections get the customer from the contract they
-- belong to; new ones carry it from the moment they are posted.
UPDATE "TreasuryTransaction" t
SET "customerId" = c."customerId"
FROM "Contract" c
WHERE t."contractId" = c.id
  AND t."customerId" IS NULL
  AND t."partyType" IN ('RENTAL', 'MAINTENANCE_CONTRACT');
