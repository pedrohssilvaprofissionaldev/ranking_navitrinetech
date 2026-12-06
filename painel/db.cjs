const mysql = require('mysql2/promise');

function connectionOptions() {
  return {
    host: process.env.MYSQL_HOST || 'srv719.hstgr.io',
    port: Number(process.env.MYSQL_PORT || 3306),
    user: process.env.MYSQL_USER,
    password: process.env.MYSQL_PASSWORD,
    database: process.env.MYSQL_DATABASE || 'u865139100_ranking_db',
    ssl: { rejectUnauthorized: true, verifyIdentity: true },
    connectTimeout: 8000,
  };
}

module.exports = { mysql, connectionOptions };
