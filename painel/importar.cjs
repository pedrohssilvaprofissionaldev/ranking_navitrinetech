const fs = require('node:fs/promises');
const path = require('node:path');
const readline = require('node:readline');
const { mysql, connectionOptions } = require('./db.cjs');

async function main() {
  if (process.stdin.isTTY) process.stdin.setRawMode(true);
  const input = readline.createInterface({ input: process.stdin, terminal: false });
  process.stdout.write('Aguardando credencial pelo stdin.\n');
  const [password] = await new Promise(resolve => input.once('line', line => resolve([line])));
  input.close();
  if (process.stdin.isTTY) process.stdin.setRawMode(false);
  process.stdin.pause();
  const db = await mysql.createConnection({
    ...connectionOptions(), user: 'u865139100_ranking_prod', password, multipleStatements: true,
  });
  try {
    for (const file of ['mysql.sql', 'levissimo.sql', 'acesso.sql', 'identidade-firebird.sql']) {
      const sql = await fs.readFile(path.join(__dirname, '..', 'sql', file), 'utf8');
      await db.query(sql);
      console.log(file + ' aplicado');
    }
    const [rows] = await db.query('SHOW FULL TABLES');
    console.table(rows);
  } finally {
    await db.end();
  }
}

main().catch(error => {
  console.error(error.code || error.name, error.sqlMessage || '');
  process.exitCode = 1;
});


