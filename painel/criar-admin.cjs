const readline = require('node:readline');
const { mysql, connectionOptions } = require('./db.cjs');
const { hash } = require('./senhas.cjs');

async function main() {
  const email = process.argv[2]?.trim().toLowerCase();
  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('Informe o e-mail do administrador.');
  }
  console.log('Digite a senha do administrador e pressione Enter.');
  if (process.stdin.isTTY) process.stdin.setRawMode(true);
  const input = readline.createInterface({ input: process.stdin, terminal: false });
  let password;
  try {
    for await (const line of input) {
      password = line;
      break;
    }
  } finally {
    input.close();
    if (process.stdin.isTTY) process.stdin.setRawMode(false);
    process.stdin.pause();
  }
  if (!password || password.length < 12 || password.length > 128) throw new Error('Use de 12 a 128 caracteres.');
  const db = await mysql.createConnection(connectionOptions());
  try {
    await db.execute('INSERT INTO usuario_painel (email, senha_hash, administrador) VALUES (?, ?, TRUE)', [email, hash(password)]);
    console.log('Administrador cadastrado.');
  } finally {
    await db.end();
  }
}

main().catch(error => {
  console.error(error.code || error.message);
  process.exitCode = 1;
});
