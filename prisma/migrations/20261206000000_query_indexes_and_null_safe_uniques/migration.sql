-- Indexes for the org-scoped queries the app actually runs, and unique constraints that also
-- hold for rows without an organization.
--
-- Plain CREATE INDEX (not CONCURRENTLY): Prisma runs a migration as one script, where
-- CONCURRENTLY is not allowed. The affected tables are small; writes to them wait for the build.

-- ---------------------------------------------------------------------------
-- Redundant / superseded indexes
-- ---------------------------------------------------------------------------

-- token is @unique, which already has the index "sessions_token_key".
DROP INDEX IF EXISTS "sessions_token_idx";

-- Single-column organizationId indexes are prefixes of the composite indexes below.
DROP INDEX IF EXISTS "alert_history_organizationId_idx";
DROP INDEX IF EXISTS "deployments_organizationId_idx";
DROP INDEX IF EXISTS "incidents_organizationId_idx";
DROP INDEX IF EXISTS "dashboards_organizationId_idx";
DROP INDEX IF EXISTS "trend_data_organizationId_idx";

-- ---------------------------------------------------------------------------
-- Query indexes
-- ---------------------------------------------------------------------------

-- Expired-session cleanup.
CREATE INDEX IF NOT EXISTS "sessions_expiresAt_idx" ON "sessions"("expiresAt");

-- History list, export and analytics: organization + createdAt range/order.
CREATE INDEX IF NOT EXISTS "alert_history_organizationId_createdAt_idx" ON "alert_history"("organizationId", "createdAt");

-- DORA calculation (project + startedAt range) and the deployments list.
CREATE INDEX IF NOT EXISTS "deployments_organizationId_projectId_startedAt_idx" ON "deployments"("organizationId", "projectId", "startedAt");

-- MTTR (project + detectedAt range) and the incidents list with or without a project.
CREATE INDEX IF NOT EXISTS "incidents_organizationId_projectId_detectedAt_idx" ON "incidents"("organizationId", "projectId", "detectedAt");
CREATE INDEX IF NOT EXISTS "incidents_organizationId_detectedAt_idx" ON "incidents"("organizationId", "detectedAt");

-- Dashboard list and "unset the other defaults" for a user.
CREATE INDEX IF NOT EXISTS "dashboards_organizationId_userId_idx" ON "dashboards"("organizationId", "userId");

-- Recorded trends: organization + metric (+ project), newest points first.
CREATE INDEX IF NOT EXISTS "trend_data_organizationId_metric_projectId_timestamp_idx" ON "trend_data"("organizationId", "metric", "projectId", "timestamp");

-- ---------------------------------------------------------------------------
-- Unique constraints that include the nullable organizationId
-- ---------------------------------------------------------------------------
--
-- PostgreSQL treats NULLs as distinct in unique indexes, so the Prisma @@unique indexes on
-- (organizationId, ...) never stopped duplicates among rows with organizationId NULL
-- (single-tenant installs). Remove such duplicates first, keeping the most recently written
-- row, then make the constraints NULL-safe:
--   PostgreSQL 15+: recreate the same-named index with NULLS NOT DISTINCT (Prisma keeps seeing
--                   the index it expects).
--   older servers:  add a partial unique index over the other columns WHERE organizationId IS NULL.
-- Prisma's schema language can express neither; see the comments in schema.prisma.

DELETE FROM "alert_channels" a
USING "alert_channels" b
WHERE a."organizationId" IS NULL
  AND b."organizationId" IS NULL
  AND a."type" = b."type"
  AND (a."updatedAt", a."id") < (b."updatedAt", b."id");

DELETE FROM "pipeline_status" a
USING "pipeline_status" b
WHERE a."organizationId" IS NULL
  AND b."organizationId" IS NULL
  AND a."projectId" = b."projectId"
  AND a."pipelineId" = b."pipelineId"
  AND (a."updatedAt", a."id") < (b."updatedAt", b."id");

DELETE FROM "dora_metrics" a
USING "dora_metrics" b
WHERE a."organizationId" IS NULL
  AND b."organizationId" IS NULL
  AND a."projectId" = b."projectId"
  AND a."period" = b."period"
  AND a."periodStart" = b."periodStart"
  AND (a."calculatedAt", a."id") < (b."calculatedAt", b."id");

DO $$
BEGIN
  IF current_setting('server_version_num')::int >= 150000 THEN
    DROP INDEX IF EXISTS "alert_channels_organizationId_type_key";
    EXECUTE 'CREATE UNIQUE INDEX "alert_channels_organizationId_type_key" '
         || 'ON "alert_channels"("organizationId", "type") NULLS NOT DISTINCT';

    DROP INDEX IF EXISTS "pipeline_status_organizationId_projectId_pipelineId_key";
    EXECUTE 'CREATE UNIQUE INDEX "pipeline_status_organizationId_projectId_pipelineId_key" '
         || 'ON "pipeline_status"("organizationId", "projectId", "pipelineId") NULLS NOT DISTINCT';

    DROP INDEX IF EXISTS "dora_metrics_organizationId_projectId_period_periodStart_key";
    EXECUTE 'CREATE UNIQUE INDEX "dora_metrics_organizationId_projectId_period_periodStart_key" '
         || 'ON "dora_metrics"("organizationId", "projectId", "period", "periodStart") NULLS NOT DISTINCT';
  ELSE
    CREATE UNIQUE INDEX IF NOT EXISTS "alert_channels_null_org_type_key"
      ON "alert_channels"("type") WHERE "organizationId" IS NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS "pipeline_status_null_org_projectId_pipelineId_key"
      ON "pipeline_status"("projectId", "pipelineId") WHERE "organizationId" IS NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS "dora_metrics_null_org_projectId_period_periodStart_key"
      ON "dora_metrics"("projectId", "period", "periodStart") WHERE "organizationId" IS NULL;
  END IF;
END
$$;
