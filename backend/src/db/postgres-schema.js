import { getTableColumns, getTableName, isTable } from 'drizzle-orm';
import { getTableConfig } from 'drizzle-orm/sqlite-core';
import {
  boolean,
  integer,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import * as sqliteSchema from './schema.js';

function buildPostgresColumn(column) {
  let builder;
  if (column.dataType === 'boolean') {
    builder = boolean(column.name);
  } else if (column.dataType === 'date') {
    builder = timestamp(column.name, { withTimezone: true, mode: 'date' });
  } else if (column.columnType === 'SQLiteReal') {
    builder = real(column.name);
  } else if (column.dataType === 'number') {
    builder = integer(column.name);
  } else {
    builder = text(column.name);
  }

  if (column.primary) builder = builder.primaryKey();
  else if (column.notNull) builder = builder.notNull();
  if (column.isUnique) builder = builder.unique();
  if (column.hasDefault && column.default !== undefined) builder = builder.default(column.default);
  return builder;
}

const entries = Object.entries(sqliteSchema).filter(([, value]) => isTable(value));
const postgresTables = Object.fromEntries(entries.map(([exportName, sqliteTable]) => {
  const columns = getTableColumns(sqliteTable);
  const config = getTableConfig(sqliteTable);
  const pgColumns = Object.fromEntries(Object.entries(columns).map(([key, column]) => [key, buildPostgresColumn(column)]));
  const pgTableDefinition = pgTable(getTableName(sqliteTable), pgColumns, (table) => {
    const extra = {};
    const compositePrimaryKey = config.primaryKeys.flatMap((key) => key.columns);
    if (compositePrimaryKey.length > 0) {
      extra.primaryKey = primaryKey({ columns: compositePrimaryKey.map((column) => table[Object.keys(columns).find((key) => columns[key] === column)]) });
    }
    // The SQLite DDL already protects shared group memory with this composite
    // unique key. Keep that same behavior on the PostgreSQL/Neon schema.
    if (getTableName(sqliteTable) === 'swarm_memory') {
      extra.groupMemoryUnique = uniqueIndex('swarm_memory_group_key_unique').on(table.groupId, table.key);
    }
    return extra;
  });
  return [exportName, pgTableDefinition];
}));

// Relational query helpers in this application only use single-table lookups;
// keeping the canonical exports here makes all Drizzle query builders use the
// correct PostgreSQL column instances without duplicating the model by hand.
export const postgresSchema = Object.freeze(postgresTables);
export const postgresTableEntries = Object.freeze(entries.map(([exportName, table]) => ({
  exportName,
  sqliteTable: table,
  postgresTable: postgresTables[exportName],
  config: getTableConfig(table),
})));
