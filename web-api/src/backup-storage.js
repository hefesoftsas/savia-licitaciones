// Single SELECT statements and schema introspection bypass the write gate.
// Treat other SQL conservatively regardless of the execution method used.
function isRead(sql) {
  return /^\s*(?:SELECT\b[^;]*|PRAGMA\s+(?:index_list|table_info)\s*\([^;]*\))\s*;?\s*$/i.test(sql);
}

function guardDatabase(db, write, statements = new WeakMap()) {
  function wrapStatement(native, read) {
    const execute = method => (...args) => read
      ? native[method](...args)
      : write(() => native[method](...args));
    const statement = {
      bind: (...args) => wrapStatement(native.bind(...args), read),
      first: execute('first'),
      all: execute('all'),
      raw: execute('raw'),
      run: execute('run'),
    };
    statements.set(statement, { native, read });
    return statement;
  }

  const guarded = {
    prepare: sql => wrapStatement(db.prepare(sql), isRead(sql)),
    batch(items) {
      const entries = items.map(item => statements.get(item));
      const batch = () => db.batch(items.map((item, index) => entries[index]?.native ?? item));
      return entries.every(entry => entry?.read) ? batch() : write(batch);
    },
  };
  if (db.exec) guarded.exec = sql => write(() => db.exec(sql));
  if (db.dump) guarded.dump = () => db.dump();
  if (db.withSession) guarded.withSession = (...args) => guardDatabase(db.withSession(...args), write, statements);
  if (db.getBookmark) guarded.getBookmark = () => db.getBookmark();
  return guarded;
}

function guardBucket(bucket, write) {
  const multipart = upload => ({
    key: upload.key,
    uploadId: upload.uploadId,
    uploadPart: (...args) => write(() => upload.uploadPart(...args)),
    complete: (...args) => write(() => upload.complete(...args)),
    abort: () => write(() => upload.abort()),
  });
  return {
    get: (...args) => bucket.get(...args),
    head: (...args) => bucket.head(...args),
    list: (...args) => bucket.list(...args),
    put: (...args) => write(() => bucket.put(...args)),
    delete: (...args) => write(() => bucket.delete(...args)),
    createMultipartUpload: (...args) => write(async () => multipart(await bucket.createMultipartUpload(...args))),
    resumeMultipartUpload: (...args) => multipart(bucket.resumeMultipartUpload(...args)),
  };
}

export function guardBackupStorage(env, write) {
  return {
    ...env,
    ...(env.DB && { DB: guardDatabase(env.DB, write) }),
    ...(env.FILES && { FILES: guardBucket(env.FILES, write) }),
  };
}
