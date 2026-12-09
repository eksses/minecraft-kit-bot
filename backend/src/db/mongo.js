import { AsyncLocalStorage } from 'node:async_hooks';
import { and, eq, getTableColumns, getTableName, isNull, isTable, or, SQL, StringChunk, Param } from 'drizzle-orm';
import { getTableConfig } from 'drizzle-orm/sqlite-core';
import * as operators from 'drizzle-orm';

const sessionStorage = new AsyncLocalStorage();
const MONGO_OPERATORS = { ...operators, and, eq, isNull, or };

function quoteDatabaseField(column) {
  return column?.name || '';
}

function flattenSql(value, output = []) {
  if (value instanceof SQL) {
    for (const chunk of value.queryChunks) flattenSql(chunk, output);
  } else if (value instanceof StringChunk) {
    output.push(value.value.join(''));
  } else if (value instanceof Param) {
    output.push({ kind: 'value', value: value.value });
  } else if (Array.isArray(value)) {
    for (const item of value) flattenSql(item, output);
  } else if (value && typeof value === 'object' && value.table && typeof value.name === 'string') {
    output.push({ kind: 'column', value });
  } else if (typeof value === 'string') {
    output.push(value);
  } else if (value !== undefined && value !== null) {
    output.push(value);
  }
  return output;
}

function tokenizeSql(expression) {
  const tokens = [];
  const pattern = /(<=|>=|<>|!=|=|<|>|[(),])|\b(and|or|not|is|null|in|like)\b/ig;
  for (const part of flattenSql(expression)) {
    if (typeof part !== 'string') {
      tokens.push(part);
      continue;
    }
    let lastIndex = 0;
    for (const match of part.matchAll(pattern)) {
      const precedingText = part.slice(lastIndex, match.index).trim();
      if (precedingText) tokens.push(precedingText);
      tokens.push(match[1] || match[2].toLowerCase());
      lastIndex = match.index + match[0].length;
    }
    const trailingText = part.slice(lastIndex).trim();
    if (trailingText) tokens.push(trailingText);
  }
  return tokens;
}

function stripOuterParentheses(tokens) {
  let current = tokens;
  while (current[0] === '(' && current.at(-1) === ')') {
    let depth = 0;
    let wrapsEntireExpression = true;
    for (let index = 0; index < current.length; index += 1) {
      if (current[index] === '(') depth += 1;
      if (current[index] === ')') depth -= 1;
      if (depth === 0 && index < current.length - 1) {
        wrapsEntireExpression = false;
        break;
      }
    }
    if (!wrapsEntireExpression) break;
    current = current.slice(1, -1);
  }
  return current;
}

function splitTopLevel(tokens, operator) {
  let depth = 0;
  let start = 0;
  const parts = [];
  for (let index = 0; index < tokens.length; index += 1) {
    if (tokens[index] === '(') depth += 1;
    else if (tokens[index] === ')') depth -= 1;
    else if (depth === 0 && tokens[index] === operator) {
      parts.push(tokens.slice(start, index));
      start = index + 1;
    }
  }
  if (parts.length === 0) return null;
  parts.push(tokens.slice(start));
  return parts;
}

function getColumnProperty(metadata, column) {
  const property = metadata.propertiesByColumn.get(column);
  if (!property) {
    throw new Error(`MongoDB adapter cannot resolve column "${quoteDatabaseField(column)}".`);
  }
  return property;
}

function compileComparison(tokens, metadata) {
  const [columnToken, operator, valueToken, ...rest] = tokens;
  if (columnToken?.kind !== 'column') {
    throw new Error('MongoDB adapter received an unsupported database filter.');
  }
  const field = getColumnProperty(metadata, columnToken.value);

  if (operator === 'is' && valueToken === 'null') return { [field]: null };
  if (operator === 'is' && valueToken === 'not' && rest[0] === 'null') return { [field]: { $exists: true, $ne: null } };
  if (operator === 'in') {
    const values = tokens.filter((token) => token?.kind === 'value').map((token) => token.value);
    return { [field]: { $in: values } };
  }

  if (operator === 'like') {
    const pattern = valueToken?.kind === 'value' ? String(valueToken.value) : '';
    const escaped = pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replaceAll('%', '.*').replaceAll('_', '.');
    return { [field]: { $regex: escaped, $options: 'i' } };
  }

  const value = valueToken?.kind === 'value' ? valueToken.value : undefined;
  if (rest.length > 0 || value === undefined) {
    throw new Error('MongoDB adapter received an unsupported database comparison.');
  }
  const mongoOperator = ({ '=': null, '!=': '$ne', '<>': '$ne', '>': '$gt', '>=': '$gte', '<': '$lt', '<=': '$lte' })[operator];
  if (mongoOperator === undefined) throw new Error(`MongoDB adapter does not support the "${operator}" filter.`);
  return mongoOperator ? { [field]: { [mongoOperator]: value } } : { [field]: value };
}

export function compileMongoFilter(expression, metadata) {
  if (expression === undefined || expression === null) return {};
  if (typeof expression === 'object' && !(expression instanceof SQL) && Object.keys(expression).length === 0) return {};
  const tokens = stripOuterParentheses(tokenizeSql(expression));
  if (tokens.length === 0) return {};

  const orParts = splitTopLevel(tokens, 'or');
  if (orParts) return { $or: orParts.map((part) => compileMongoFilterFromTokens(part, metadata)) };
  const andParts = splitTopLevel(tokens, 'and');
  if (andParts) return { $and: andParts.map((part) => compileMongoFilterFromTokens(part, metadata)) };
  return compileMongoFilterFromTokens(tokens, metadata);
}

function compileMongoFilterFromTokens(rawTokens, metadata) {
  const tokens = stripOuterParentheses(rawTokens);
  if (tokens[0] === 'not') return { $nor: [compileMongoFilterFromTokens(tokens.slice(1), metadata)] };
  if (tokens[0] === 'is' && tokens[1] === 'null') {
    const field = getColumnProperty(metadata, tokens[2]?.value);
    return { [field]: { $ne: null } };
  }

  const orParts = splitTopLevel(tokens, 'or');
  if (orParts) return { $or: orParts.map((part) => compileMongoFilterFromTokens(part, metadata)) };
  const andParts = splitTopLevel(tokens, 'and');
  if (andParts) return { $and: andParts.map((part) => compileMongoFilterFromTokens(part, metadata)) };
  return compileComparison(tokens, metadata);
}

function isSqlCount(expression) {
  return expression instanceof SQL && flattenSql(expression).some((part) => typeof part === 'string' && /count\s*\(\s*\*\s*\)/i.test(part));
}

function getMetadataMap(schema) {
  const byTable = new Map();
  const byName = new Map();
  for (const [exportName, table] of Object.entries(schema).filter(([, value]) => isTable(value))) {
    const columns = getTableColumns(table);
    const propertiesByColumn = new Map(Object.entries(columns).map(([property, column]) => [column, property]));
    const propertiesByName = new Map(Object.entries(columns).map(([property, column]) => [column.name, property]));
    const config = getTableConfig(table);
    const metadata = {
      exportName,
      table,
      name: getTableName(table),
      columns,
      propertiesByColumn,
      propertiesByName,
      config,
      primaryProperties: config.primaryKeys.flatMap((key) => key.columns.map((column) => propertiesByColumn.get(column))),
    };
    for (const [property, column] of Object.entries(columns)) {
      if (column.primary && !metadata.primaryProperties.includes(property)) metadata.primaryProperties.push(property);
    }
    byTable.set(table, metadata);
    byName.set(metadata.name, metadata);
  }
  return { byTable, byName };
}

function getColumnTarget(metadata, target) {
  const targets = Array.isArray(target) ? target : [target];
  return targets.map((column) => {
    if (typeof column === 'string' && metadata.columns[column]) return column;
    return getColumnProperty(metadata, column);
  });
}

function toMongoDocument(metadata, values = {}, { applyDefaults = false } = {}) {
  const document = {};
  for (const [property, column] of Object.entries(metadata.columns)) {
    if (Object.hasOwn(values, property) && values[property] !== undefined) {
      document[property] = values[property];
    } else if (applyDefaults && column.hasDefault && column.default !== undefined) {
      document[property] = column.default;
    }
  }
  return document;
}

function removeMongoId(document) {
  if (!document) return document;
  const { _id, ...row } = document;
  return row;
}

function projectDocument(document, selection, metadata) {
  if (!selection) return removeMongoId(document);
  const row = {};
  for (const [alias, value] of Object.entries(selection)) {
    if (value && value.table && typeof value.name === 'string') {
      row[alias] = document[getColumnProperty(metadata, value)];
    } else if (isSqlCount(value)) {
      row[alias] = document[alias] ?? 0;
    }
  }
  return row;
}

function sortObject(orderBy, metadata) {
  const sort = {};
  for (const expression of orderBy || []) {
    const tokens = tokenizeSql(expression);
    const column = tokens.find((token) => token?.kind === 'column')?.value;
    if (!column) continue;
    const direction = tokens.some((token) => token === 'desc') ? -1 : 1;
    sort[getColumnProperty(metadata, column)] = direction;
  }
  return sort;
}

function mergeFilters(...filters) {
  const nonEmpty = filters.filter((filter) => filter && Object.keys(filter).length > 0);
  if (nonEmpty.length === 0) return {};
  if (nonEmpty.length === 1) return nonEmpty[0];
  return { $and: nonEmpty };
}

function mapDuplicateError(error, tableName) {
  if (error?.code === 11000 || error?.code === 11001 || /E11000 duplicate key/i.test(error?.message || '')) {
    const mapped = new Error(`UNIQUE constraint failed in ${tableName}: ${error.message}`);
    mapped.code = '23505';
    mapped.cause = error;
    return mapped;
  }
  return error;
}

function ensureSupportedFilter(filter) {
  if (!filter || Object.keys(filter).length === 0) return true;
  if (filter.$and) return filter.$and.every(ensureSupportedFilter);
  if (filter.$or) return filter.$or.every(ensureSupportedFilter);
  if (filter.$nor) return filter.$nor.every(ensureSupportedFilter);
  return true;
}

class MongoSelectQuery {
  constructor(database, selection) {
    this.database = database;
    this.selection = selection;
    this.table = null;
    this.filter = {};
    this.orderByExpressions = [];
    this.groupByExpression = null;
    this.limitValue = null;
    this.offsetValue = null;
  }

  from(table) { this.table = table; return this; }
  where(expression) { this.filter = expression; return this; }
  orderBy(...expressions) { this.orderByExpressions = expressions; return this; }
  groupBy(...expressions) { this.groupByExpression = expressions[0] || null; return this; }
  limit(value) { this.limitValue = value; return this; }
  offset(value) { this.offsetValue = value; return this; }
  get() { return this.execute().then((rows) => rows[0]); }
  all() { return this.execute(); }
  run() { return this.execute(); }
  then(resolve, reject) { return this.execute().then(resolve, reject); }
  catch(reject) { return this.execute().catch(reject); }
  finally(callback) { return this.execute().finally(callback); }

  async execute() {
    if (!this.table) throw new Error('A MongoDB select query is missing its collection.');
    const metadata = this.database.metadata.byTable.get(this.table);
    if (!metadata) throw new Error('MongoDB adapter received a table outside the application schema.');
    const filter = compileMongoFilter(typeof this.filter === 'function'
      ? this.filter(metadata.columns, MONGO_OPERATORS)
      : this.filter, metadata);
    if (!ensureSupportedFilter(filter)) throw new Error('MongoDB adapter received an unsupported filter.');
    const collection = this.database.collection(metadata);
    const session = this.database.session;
    const isCount = Object.values(this.selection || {}).some(isSqlCount);

    if (this.groupByExpression && isCount) {
      const groupColumn = this.groupByExpression;
      const property = getColumnProperty(metadata, groupColumn);
      const rows = await collection.aggregate([
        { $match: filter },
        { $group: { _id: `$${property}`, count: { $sum: 1 } } },
      ], session ? { session } : {}).toArray();
      return rows.map((row) => {
        const document = { ...row, [Object.keys(this.selection).find((key) => isSqlCount(this.selection[key])) || 'count']: row.count };
        for (const [alias, field] of Object.entries(this.selection)) {
          if (field?.table && typeof field.name === 'string') document[alias] = row._id;
        }
        return projectDocument(document, this.selection, metadata);
      });
    }

    if (isCount) {
      const count = await collection.countDocuments(filter, session ? { session } : {});
      const key = Object.keys(this.selection).find((alias) => isSqlCount(this.selection[alias]));
      return [{ [key]: count }];
    }

    let cursor = collection.find(filter, session ? { session } : {});
    const sort = sortObject(this.orderByExpressions, metadata);
    if (Object.keys(sort).length > 0) cursor = cursor.sort(sort);
    if (this.offsetValue) cursor = cursor.skip(this.offsetValue);
    if (this.limitValue !== null) cursor = cursor.limit(this.limitValue);
    const documents = await cursor.toArray();
    return documents.map((document) => projectDocument(document, this.selection, metadata));
  }
}

class MongoInsertQuery {
  constructor(database, table) {
    this.database = database;
    this.table = table;
    this.rows = [];
    this.conflict = null;
  }

  values(rows) { this.rows = Array.isArray(rows) ? rows : [rows]; return this; }
  onConflictDoUpdate(conflict) { this.conflict = conflict; return this; }
  run() { return this.execute(); }
  then(resolve, reject) { return this.execute().then(resolve, reject); }
  catch(reject) { return this.execute().catch(reject); }
  finally(callback) { return this.execute().finally(callback); }

  async execute() {
    const metadata = this.database.metadata.byTable.get(this.table);
    if (!metadata) throw new Error('MongoDB adapter received a table outside the application schema.');
    const collection = this.database.collection(metadata);
    const session = this.database.session;
    const documents = this.rows.map((row) => toMongoDocument(metadata, row, { applyDefaults: true }));
    try {
      if (this.conflict) {
        const fields = getColumnTarget(metadata, this.conflict.target);
        const update = toMongoDocument(metadata, this.conflict.set || {});
        for (const document of documents) {
          const filter = Object.fromEntries(fields.map((field) => [field, document[field]]));
          await collection.updateOne(filter, { $set: { ...document, ...update } }, { upsert: true, ...(session ? { session } : {}) });
        }
        return { acknowledged: true, upsertedCount: documents.length };
      }
      if (documents.length === 1) return await collection.insertOne(documents[0], session ? { session } : {});
      if (documents.length > 1) return await collection.insertMany(documents, session ? { session } : {});
      return { acknowledged: true, insertedCount: 0 };
    } catch (error) {
      throw mapDuplicateError(error, metadata.name);
    }
  }
}

class MongoUpdateQuery {
  constructor(database, table) {
    this.database = database;
    this.table = table;
    this.values = {};
    this.filter = {};
    this.selection = null;
  }

  set(values) { this.values = values || {}; return this; }
  where(expression) { this.filter = expression; return this; }
  returning(selection) { this.selection = selection || null; return this; }
  run() { return this.execute(); }
  then(resolve, reject) { return this.execute().then(resolve, reject); }
  catch(reject) { return this.execute().catch(reject); }
  finally(callback) { return this.execute().finally(callback); }

  async execute() {
    const metadata = this.database.metadata.byTable.get(this.table);
    if (!metadata) throw new Error('MongoDB adapter received a table outside the application schema.');
    const filter = compileMongoFilter(typeof this.filter === 'function'
      ? this.filter(metadata.columns, MONGO_OPERATORS)
      : this.filter, metadata);
    const values = toMongoDocument(metadata, this.values);
    const collection = this.database.collection(metadata);
    const session = this.database.session;
    const options = session ? { session } : {};

    if (!this.selection) {
      return collection.updateMany(filter, { $set: values }, options);
    }

    const matches = await collection.find(filter, options).toArray();
    const results = [];
    for (const existing of matches) {
      const safeFilter = mergeFilters(filter, { _id: existing._id });
      const updated = await collection.findOneAndUpdate(safeFilter, { $set: values }, {
        ...options,
        returnDocument: 'after',
        includeResultMetadata: false,
      });
      const document = updated?.value || updated;
      if (document) results.push(projectDocument(document, this.selection, metadata));
    }
    return results;
  }
}

class MongoDeleteQuery {
  constructor(database, table) {
    this.database = database;
    this.table = table;
    this.filter = {};
    this.selection = null;
  }

  where(expression) { this.filter = expression; return this; }
  returning(selection) { this.selection = selection || null; return this; }
  run() { return this.execute(); }
  then(resolve, reject) { return this.execute().then(resolve, reject); }
  catch(reject) { return this.execute().catch(reject); }
  finally(callback) { return this.execute().finally(callback); }

  async execute() {
    const metadata = this.database.metadata.byTable.get(this.table);
    if (!metadata) throw new Error('MongoDB adapter received a table outside the application schema.');
    const filter = compileMongoFilter(typeof this.filter === 'function'
      ? this.filter(metadata.columns, MONGO_OPERATORS)
      : this.filter, metadata);
    if (this.selection) {
      const documents = await this.database.deleteWithCascade(metadata, filter);
      return documents.map((document) => projectDocument(document, this.selection, metadata));
    }
    return this.database.deleteWithCascade(metadata, filter);
  }
}

export function createMongoDatabase({ client, database, schema }) {
  const metadata = getMetadataMap(schema);
  const adapter = {
    $client: client,
    $database: database,
    metadata,
    get session() { return sessionStorage.getStore() || null; },
    collection(tableMetadata) { return database.collection(tableMetadata.name); },

    select(selection) { return new MongoSelectQuery(adapter, selection); },
    insert(table) { return new MongoInsertQuery(adapter, table); },
    update(table) { return new MongoUpdateQuery(adapter, table); },
    delete(table) { return new MongoDeleteQuery(adapter, table); },

    query: Object.fromEntries([...metadata.byName.values()].map((tableMetadata) => [tableMetadata.exportName, {
      findMany: async (options = {}) => {
        const query = new MongoSelectQuery(adapter, null).from(tableMetadata.table);
        if (options.where) query.where(options.where);
        if (options.orderBy) query.orderBy(...(Array.isArray(options.orderBy) ? options.orderBy : [options.orderBy]));
        if (options.limit !== undefined) query.limit(options.limit);
        if (options.offset !== undefined) query.offset(options.offset);
        return query.execute();
      },
      findFirst: async (options = {}) => {
        const rows = await adapter.query[tableMetadata.exportName].findMany({ ...options, limit: 1 });
        return rows[0];
      },
    }])),

    async transaction(callback) {
      const session = client.startSession();
      try {
        let result;
        try {
          await session.withTransaction(async () => {
            result = await sessionStorage.run(session, () => callback(adapter));
          });
          return result;
        } catch (error) {
          // MongoDB standalone servers do not implement multi-document
          // transactions. Keep local development usable there; Atlas and
          // replica-set deployments use the transactional path above.
          if (!/transaction numbers are only allowed|does not support transactions/i.test(error?.message || '')) throw error;
          return callback(adapter);
        }
      } finally {
        await session.endSession();
      }
    },

    async initializeCollections() {
      for (const tableMetadata of metadata.byName.values()) {
        const collection = adapter.collection(tableMetadata);
        const primary = tableMetadata.primaryProperties;
        if (primary.length === 1) {
          await collection.createIndex({ [primary[0]]: 1 }, { unique: true, name: `${tableMetadata.name}_primary_unique` });
        } else if (primary.length > 1) {
          await collection.createIndex(Object.fromEntries(primary.map((field) => [field, 1])), { unique: true, name: `${tableMetadata.name}_primary_unique` });
        }
        for (const [property, column] of Object.entries(tableMetadata.columns)) {
          if (column.isUnique && !primary.includes(property)) {
            await collection.createIndex({ [property]: 1 }, { unique: true, name: `${tableMetadata.name}_${property}_unique` });
          }
        }
      }
      await adapter.collection(metadata.byName.get('swarm_memory')).createIndex(
        { groupId: 1, key: 1 }, { unique: true, name: 'swarm_memory_group_key_unique' },
      );
      const indexes = {
        auth_identities: [['userId']],
        action_events: [['createdAt'], ['page', 'createdAt'], ['action', 'createdAt']],
        bots: [['userId'], ['serverId'], ['groupId'], ['status']],
        delivery_queue: [['groupId'], ['status'], ['assignedBotId']],
        swarm_memory: [['groupId']],
        bot_logs: [['botId']],
        chest_locations: [['userId']],
        player_cooldowns: [['botId', 'playerName']],
        player_whitelist: [['botId', 'playerName']],
      };
      for (const [tableName, tableIndexes] of Object.entries(indexes)) {
        const tableMetadata = metadata.byName.get(tableName);
        for (const fields of tableIndexes) {
          await adapter.collection(tableMetadata).createIndex(Object.fromEntries(fields.map((field) => [field, 1])));
        }
      }
    },

    async deleteWithCascade(tableMetadata, filter, visited = new Set()) {
      const collection = adapter.collection(tableMetadata);
      const session = adapter.session;
      const options = session ? { session } : {};
      const rows = await collection.find(filter, options).toArray();
      if (rows.length === 0) return [];
      const key = `${tableMetadata.name}:${rows.map((row) => String(row._id)).join(',')}`;
      if (visited.has(key)) return [];
      visited.add(key);

      for (const childMetadata of metadata.byName.values()) {
        for (const foreignKey of childMetadata.config.foreignKeys) {
          const reference = foreignKey.reference();
          if (getTableName(reference.foreignTable) !== tableMetadata.name) continue;
          const childProperties = reference.columns.map((column) => childMetadata.propertiesByColumn.get(column));
          const parentProperties = reference.foreignColumns.map((column) => tableMetadata.propertiesByColumn.get(column));
          for (const row of rows) {
            const childFilter = Object.fromEntries(childProperties.map((property, index) => [property, row[parentProperties[index]]]));
            if (foreignKey.onDelete === 'cascade') {
              await adapter.deleteWithCascade(childMetadata, childFilter, visited);
            } else if (foreignKey.onDelete === 'set null') {
              await adapter.collection(childMetadata).updateMany(childFilter, {
                $set: Object.fromEntries(childProperties.map((property) => [property, null])),
              }, options);
            } else {
              const dependent = await adapter.collection(childMetadata).findOne(childFilter, options);
              if (dependent) {
                const error = new Error(`Foreign key constraint failed while deleting ${tableMetadata.name}.`);
                error.code = '23503';
                throw error;
              }
            }
          }
        }
      }
      await collection.deleteMany(filter, options);
      return rows.map(removeMongoId);
    },
  };
  return adapter;
}
