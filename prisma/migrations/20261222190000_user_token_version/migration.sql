-- Additive and defaulted: existing rows get 0, so nobody is signed out by the migration itself.
ALTER TABLE "User" ADD COLUMN "tokenVersion" INTEGER NOT NULL DEFAULT 0;
