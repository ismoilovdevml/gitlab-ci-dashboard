/**
 * @jest-environment node
 *
 * Guard against schema.prisma indexes that no hand-written migration creates (or that a later
 * migration dropped): the deployed database would silently lack them.
 */
import fs from 'fs';
import path from 'path';

const PRISMA_DIR = path.join(__dirname, '..', '..', '..', 'prisma');

function migrationsSql(): string {
  const dir = path.join(PRISMA_DIR, 'migrations');
  return fs
    .readdirSync(dir)
    .filter((name) => fs.statSync(path.join(dir, name)).isDirectory())
    .sort()
    .map((name) => fs.readFileSync(path.join(dir, name, 'migration.sql'), 'utf8'))
    .join('\n');
}

/** Index names Prisma derives for every @@index in schema.prisma. */
function schemaIndexNames(): string[] {
  const schema = fs.readFileSync(path.join(PRISMA_DIR, 'schema.prisma'), 'utf8');
  const names: string[] = [];
  for (const [, body] of schema.matchAll(/^model \w+ \{([\s\S]*?)^\}/gm)) {
    const table = body.match(/@@map\("([^"]+)"\)/)?.[1];
    if (!table) continue;
    for (const [, cols] of body.matchAll(/^\s*@@index\(\[([^\]]+)\]\)/gm)) {
      const columns = cols.split(',').map((c) => c.trim());
      names.push(`${table}_${columns.join('_')}_idx`);
    }
  }
  return names;
}

/** Final state of each index after applying every migration in order. */
function indexState(sql: string): Map<string, 'created' | 'dropped'> {
  const state = new Map<string, 'created' | 'dropped'>();
  for (const m of sql.matchAll(/(CREATE (?:UNIQUE )?INDEX(?: IF NOT EXISTS)?|DROP INDEX(?: IF EXISTS)?) "([^"]+)"/g)) {
    state.set(m[2], m[1].startsWith('CREATE') ? 'created' : 'dropped');
  }
  return state;
}

describe('prisma migrations', () => {
  const state = indexState(migrationsSql());

  it('create every @@index declared in schema.prisma', () => {
    const names = schemaIndexNames();
    expect(names.length).toBeGreaterThan(10);
    const missing = names.filter((name) => state.get(name) !== 'created');
    expect(missing).toEqual([]);
  });

  it('drop the redundant sessions token index and add the expiry index', () => {
    expect(state.get('sessions_token_idx')).toBe('dropped');
    expect(state.get('sessions_token_key')).toBe('created');
    expect(state.get('sessions_expiresAt_idx')).toBe('created');
  });

  it('make the organization unique constraints NULL-safe', () => {
    const sql = migrationsSql();
    for (const key of [
      'alert_channels_organizationId_type_key',
      'pipeline_status_organizationId_projectId_pipelineId_key',
      'dora_metrics_organizationId_projectId_period_periodStart_key',
    ]) {
      expect(sql).toMatch(new RegExp(`CREATE UNIQUE INDEX "${key}" '\\s*\\|\\| 'ON [^;]*NULLS NOT DISTINCT`));
    }
  });
});
