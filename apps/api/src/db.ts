// Workers-compatible database layer using D1 directly (raw SQL).
// Replaces Prisma Client which uses Node.js fs (incompatible with Workers).
//
// Provides a Prisma-like API using D1's prepare/bind/run/all/first methods.
// All SQL uses D1's parameter binding ($1, $2, ...) for safety.

import type { D1Database } from '@cloudflare/workers-types/experimental';

// Helper: convert D1 result rows to plain objects
function rowToObject(row: any): any {
  const obj: any = {};
  for (const key of Object.keys(row)) {
    obj[key] = row[key];
  }
  return obj;
}

// Helper: build WHERE clause from object (Prisma-style filters)
function buildWhere(where: Record<string, any>): { sql: string; params: any[] } {
  const conditions: string[] = [];
  const params: any[] = [];
  let paramIndex = 1;
  for (const [key, value] of Object.entries(where)) {
    if (value === undefined || value === null) continue;
    if (key.endsWith('_contains')) {
      const field = key.replace('_contains', '');
      conditions.push(`"${field}" LIKE $${paramIndex}`);
      params.push(`%${value}%`);
      paramIndex++;
    } else if (key.endsWith('_in')) {
      const field = key.replace('_in', '');
      const arr = value as any[];
      const placeholders = arr.map(() => `$${paramIndex++}`).join(',');
      conditions.push(`"${field}" IN (${placeholders})`);
      params.push(...arr);
    } else if (key === 'not') {
      // { not: null } -> IS NOT NULL
      if (value === null) {
        // This is handled at the parent level (see buildWhereObject)
      } else {
        conditions.push(`$${paramIndex} IS NOT NULL`);
        params.push(value);
        paramIndex++;
      }
    } else {
      conditions.push(`"${key}" = $${paramIndex}`);
      params.push(value);
      paramIndex++;
    }
  }
  return { sql: conditions.join(' AND '), params };
}

// Build where clause handling nested operators like { not: null }
function buildWhereObject(where: Record<string, any>): { sql: string; params: any[] } {
  const conditions: string[] = [];
  const params: any[] = [];
  let paramIndex = 1;
  for (const [key, value] of Object.entries(where)) {
    if (value === undefined) continue;
    if (key === 'not') {
      if (value === null) {
        conditions.push(`1 = 1`); // placeholder, handled per-field below
      } else if (typeof value === 'object') {
        // { not: { field: value } }
        const sub = buildWhereObject(value);
        if (sub.sql) {
          conditions.push(`NOT (${sub.sql})`);
          params.push(...sub.params);
          paramIndex += sub.params.length;
        }
      }
    } else if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
      // Nested object like { not: null } or { contains: '...' }
      const field = key;
      if (value.not === null) {
        conditions.push(`"${field}" IS NOT NULL`);
      } else if (value.contains) {
        conditions.push(`"${field}" LIKE $${paramIndex}`);
        params.push(`%${value.contains}%`);
        paramIndex++;
      } else if (value.in) {
        const arr = value.in as any[];
        const placeholders = arr.map(() => `$${paramIndex++}`).join(',');
        conditions.push(`"${field}" IN (${placeholders})`);
        params.push(...arr);
      } else if (value.not) {
        conditions.push(`"${field}" != $${paramIndex}`);
        params.push(value.not);
        paramIndex++;
      } else {
        conditions.push(`"${field}" = $${paramIndex}`);
        params.push(value);
        paramIndex++;
      }
    } else if (value === null) {
      conditions.push(`"${key}" IS NULL`);
    } else {
      conditions.push(`"${key}" = $${paramIndex}`);
      params.push(value);
      paramIndex++;
    }
  }
  return { sql: conditions.join(' AND '), params };
}

// Helper: build ORDER BY clause
function buildOrderBy(orderBy: Record<string, string>): string {
  const parts: string[] = [];
  for (const [field, dir] of Object.entries(orderBy)) {
    parts.push(`"${field}" ${dir.toUpperCase()}`);
  }
  return parts.length ? `ORDER BY ${parts.join(', ')}` : '';
}

// Helper: convert Prisma-style args to D1 SQL
function buildSelect(
  table: string,
  args?: {
    where?: Record<string, any>;
    orderBy?: Record<string, string>;
    take?: number;
    skip?: number;
    select?: Record<string, true>;
    include?: Record<string, any>;
  }
): { sql: string; params: any[] } {
  const params: any[] = [];
  let sql = `SELECT * FROM "${table}"`;
  let paramIndex = 1;

  if (args?.where) {
    const { sql: whereSql, params: whereParams } = buildWhereObject(args.where);
    if (whereSql) {
      sql += ` WHERE ${whereSql}`;
      params.push(...whereParams);
      paramIndex += whereParams.length;
    }
  }

  if (args?.orderBy) {
    sql += ` ${buildOrderBy(args.orderBy)}`;
  }

  if (args?.take !== undefined) {
    sql += ` LIMIT $${paramIndex++}`;
    params.push(args.take);
  }

  if (args?.skip !== undefined) {
    sql += ` OFFSET $${paramIndex++}`;
    params.push(args.skip);
  }

  return { sql, params };
}

export function createD1Model(db: D1Database, table: string) {
  return {
    async findUnique(args: { where: Record<string, any> }): Promise<any | null> {
      const { sql, params } = buildSelect(table, { ...args, take: 1 });
      const stmt = db.prepare(sql);
      for (let i = 0; i < params.length; i++) {
        stmt.bind(i + 1, params[i]);
      }
      const result = await stmt.first();
      return result ? rowToObject(result) : null;
    },

    async findMany(args?: {
      where?: Record<string, any>;
      orderBy?: Record<string, string>;
      take?: number;
      skip?: number;
      include?: Record<string, any>;
    }): Promise<any[]> {
      const { sql, params } = buildSelect(table, args);
      const stmt = db.prepare(sql);
      for (let i = 0; i < params.length; i++) {
        stmt.bind(i + 1, params[i]);
      }
      const result = await stmt.all();
      let rows = (result.results as any[]).map(rowToObject);

      // Basic include support: fetch related records and merge
      if (args?.include) {
        rows = await applyInclude(db, table, rows, args.include);
      }

      return rows;
    },

    async count(args?: { where?: Record<string, any> }): Promise<number> {
      const whereClause = args?.where ? buildWhereObject(args.where) : { sql: '', params: [] };
      let sql = `SELECT COUNT(*) as count FROM "${table}"`;
      const params: any[] = [];
      if (whereClause.sql) {
        sql += ` WHERE ${whereClause.sql}`;
        params.push(...whereClause.params);
      }
      const stmt = db.prepare(sql);
      for (let i = 0; i < params.length; i++) {
        stmt.bind(i + 1, params[i]);
      }
      const result = await stmt.first();
      return result ? Number(result.count) : 0;
    },

    async create(data: Record<string, any>): Promise<any> {
      const fields = Object.keys(data);
      const values = Object.values(data);
      const placeholders = fields.map((_, i) => `$${i + 1}`).join(', ');
      const fieldList = fields.map(f => `"${f}"`).join(', ');
      const sql = `INSERT INTO "${table}" (${fieldList}) VALUES (${placeholders}) RETURNING *`;
      const stmt = db.prepare(sql);
      for (let i = 0; i < values.length; i++) {
        stmt.bind(i + 1, values[i]);
      }
      const result = await stmt.first();
      return result ? rowToObject(result) : null;
    },

    async update(args: { where: Record<string, any>; data: Record<string, any> }): Promise<any> {
      const setParts: string[] = [];
      const params: any[] = [];
      let paramIndex = 1;
      for (const [key, value] of Object.entries(args.data)) {
        setParts.push(`"${key}" = $${paramIndex++}`);
        params.push(value);
      }
      const { sql: whereSql, params: whereParams } = buildWhereObject(args.where);
      params.push(...whereParams);
      const sql = `UPDATE "${table}" SET ${setParts.join(', ')} WHERE ${whereSql} RETURNING *`;
      const stmt = db.prepare(sql);
      for (let i = 0; i < params.length; i++) {
        stmt.bind(i + 1, params[i]);
      }
      const result = await stmt.first();
      return result ? rowToObject(result) : null;
    },

    async upsert(args: {
      where: Record<string, any>;
      create: Record<string, any>;
      update: Record<string, any>;
    }): Promise<any> {
      const existing = await this.findUnique({ where: args.where });
      if (existing) {
        return this.update({ where: args.where, data: args.update });
      }
      return this.create(args.create);
    },

    async deleteMany(args: { where: Record<string, any> }): Promise<{ count: number }> {
      const { sql: whereSql, params } = buildWhereObject(args.where);
      const sql = `DELETE FROM "${table}" WHERE ${whereSql}`;
      const stmt = db.prepare(sql);
      for (let i = 0; i < params.length; i++) {
        stmt.bind(i + 1, params[i]);
      }
      const result = await stmt.run();
      return { count: result.meta?.changes ?? 0 };
    },

    async delete(args: { where: Record<string, any> }): Promise<any> {
      const { sql: whereSql, params } = buildWhereObject(args.where);
      const sql = `DELETE FROM "${table}" WHERE ${whereSql} RETURNING *`;
      const stmt = db.prepare(sql);
      for (let i = 0; i < params.length; i++) {
        stmt.bind(i + 1, params[i]);
      }
      const result = await stmt.first();
      return result ? rowToObject(result) : null;
    },

    async groupBy(args: {
      by: string[];
      where?: Record<string, any>;
      _count?: Record<string, any>;
    }): Promise<any[]> {
      const byList = args.by.map(f => `"${f}"`).join(', ');
      const whereClause = args.where ? buildWhereObject(args.where) : { sql: '', params: [] };
      let sql = `SELECT ${byList}, COUNT(*) as _count FROM "${table}"`;
      const params: any[] = [];
      if (whereClause.sql) {
        sql += ` WHERE ${whereClause.sql}`;
        params.push(...whereClause.params);
      }
      sql += ` GROUP BY ${byList}`;
      const stmt = db.prepare(sql);
      for (let i = 0; i < params.length; i++) {
        stmt.bind(i + 1, params[i]);
      }
      const result = await stmt.all();
      return (result.results as any[]).map(rowToObject);
    },

    // Raw query execution - supports both tagged template and regular call
    async $queryRaw(strings: TemplateStringsArray | string, ...values: any[]): Promise<any[]> {
      let sql: string;
      if (typeof strings === 'string') {
        sql = strings;
      } else {
        // Tagged template: interpolate values as $1, $2, ...
        sql = '';
        for (let i = 0; i < strings.length; i++) {
          sql += strings[i];
          if (i < values.length) sql += `$${i + 1}`;
        }
      }
      const stmt = db.prepare(sql);
      for (let i = 0; i < values.length; i++) {
        stmt.bind(i + 1, values[i]);
      }
      const result = await stmt.all();
      return (result.results as any[]).map(rowToObject);
    },
  };
}

// Apply include for single-level relations
async function applyInclude(
  db: D1Database,
  table: string,
  rows: any[],
  include: Record<string, any>
): Promise<any[]> {
  for (const [relation, opts] of Object.entries(include)) {
    if (opts === true || opts === undefined) continue;
    // Determine the foreign key relation
    // For simplicity, handle common cases:
    // - questions: Question.topicId -> Topic.id
    // - checkpoints: LessonCheckpoint.lessonId -> Lesson.id
    // - options: QuestionOption.questionId -> Question.id
    // - topic: Question.topicId -> Topic.id
    const fkMap: Record<string, { fkTable: string; fkColumn: string; pkColumn: string }> = {
      questions: { fkTable: 'Question', fkColumn: 'topicId', pkColumn: 'id' },
      lessons: { fkTable: 'Lesson', fkColumn: 'topicId', pkColumn: 'id' },
      topic: { fkTable: 'Topic', fkColumn: 'id', pkColumn: 'topicId' },
      checkpoints: { fkTable: 'LessonCheckpoint', fkColumn: 'lessonId', pkColumn: 'id' },
      question: { fkTable: 'Question', fkColumn: 'id', pkColumn: 'questionId' },
      options: { fkTable: 'QuestionOption', fkColumn: 'questionId', pkColumn: 'id' },
    };
    const map = fkMap[relation];
    if (!map) continue;

    // Collect IDs from parent rows
    const ids = rows.map((row: any) => row[map.pkColumn ?? 'id']).filter(Boolean);
    if (ids.length === 0) continue;

    // Fetch related records
    const placeholders = ids.map(() => `$`).join(',');
    // Build WHERE IN clause
    const whereConditions = `"${map.fkColumn}" IN (${ids.map((_, i) => `$${i + 1}`).join(', ')})`;
    const sql = `SELECT * FROM "${map.fkTable}" WHERE ${whereConditions}`;
    const stmt = db.prepare(sql);
    for (let i = 0; i < ids.length; i++) {
      stmt.bind(i + 1, ids[i]);
    }
    const result = await stmt.all();
    const related = (result.results as any[]).map(rowToObject);

    // Group related records by foreign key
    const byFk: Record<string, any[]> = {};
    for (const rel of related) {
      const fk = rel[map.fkColumn];
      if (!byFk[fk]) byFk[fk] = [];
      byFk[fk].push(rel);
    }

    // Attach to parent rows
    for (const row of rows) {
      const fk = row[map.pkColumn ?? 'id'];
      row[relation] = byFk[fk] ?? (Array.isArray(opts) || opts === true ? [] : null);
    }
  }
  return rows;
}

export function createPrisma(db: D1Database) {
  const models: Record<string, any> = {};
  const tables = [
    'User', 'UserProfile', 'Session', 'Topic', 'Lesson', 'LessonCheckpoint',
    'Question', 'QuestionOption', 'QuestionAttempt', 'PracticeSession',
    'PracticeSessionQuestion', 'MockTest', 'MockTestAttempt', 'MockAttemptQuestion',
    'Bookmark', 'UserProgress', 'Company', 'ImportSource', 'ImportJob',
    'RawPage', 'CandidateQuestion', 'QuestionFlag', 'AdminAuditLog',
    'ResourceChecklistProgress', 'LearningChapterProgress', 'StreakDay',
    'StudyDay', 'StudySession',
  ];
  for (const table of tables) {
    models[table] = createD1Model(db, table);
  }
  return models as any;
}
