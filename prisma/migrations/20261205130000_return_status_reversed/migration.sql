-- Additive: an approved return that was undone is REVERSED (distinct from REJECTED).
ALTER TYPE "ReturnStatus" ADD VALUE IF NOT EXISTS 'REVERSED';
