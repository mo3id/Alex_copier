-- Enable background polling/sweeps only when the server can afford it.
ALTER TABLE "SystemSetting"
  ADD COLUMN "backgroundTasksEnabled" BOOLEAN NOT NULL DEFAULT false;
