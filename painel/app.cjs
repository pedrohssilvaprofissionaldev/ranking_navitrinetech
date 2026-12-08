const express = require('express');
const session = require('express-session');
const MySQLStore = require('express-mysql-session')(session);
const { randomBytes } = require('node:crypto');
const { readFileSync } = require('node:fs');
const path = require('node:path');
const { mysql, connectionOptions } = require('./db.cjs');
const { hash, matches } = require('./senhas.cjs');

const app = express();
const pool = mysql.createPool({ ...connectionOptions(), dateStrings: true });
const secret = process.env.SESSION_SECRET;
if (!secret || secret.length < 32) throw new Error('Defina SESSION_SECRET com pelo menos 32 caracteres.');
const production = process.env.NODE_ENV === 'production';
const vercel = process.env.VERCEL === '1';
const store = vercel ? new MySQLStore({
  createDatabaseTable: false,
  clearExpired: false,
  schema: { tableName: 'sessao_painel' },
}, pool) : undefined;
if (vercel || process.env.TRUST_PROXY === '1') app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(express.urlencoded({ extended: false, limit: '16kb' }));
app.use('/assets', express.static(path.join(__dirname, 'public', 'assets')));
app.use(session({
  name: 'ranking.sid', secret, store, resave: false, saveUninitialized: false,
  cookie: { httpOnly: true, sameSite: 'lax', secure: production, maxAge: 8 * 60 * 60 * 1000 },
}));

const escape = value => String(value ?? '').replace(/[&<>"']/g, c =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const money = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const number = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 2 });
const field = (label, name, type, extra = '') =>
  '<label>' + label + '<input name="' + name + '" type="' + type + '" ' + extra + ' required></label>';
const token = req => '<input type="hidden" name="csrf" value="' + req.session.csrf + '">';
const productName = 'Ranking De Vendas Pro';
const logo = '/assets/identidade-na-vitrine-tech.png';
const message = text => '<p role="status" class="status">' + escape(text) + '</p>';

function page(res, req, title, content) {
  const login = req.path === '/entrar';
  const link = (href, label, symbol) => '<a href="' + href + '"' +
    (req.path === href ? ' aria-current="page"' : '') + '><span class="nav-icon" aria-hidden="true">' +
    symbol + '</span>' + label + '</a>';
  const nav = req.user ? '<nav aria-label="Menu principal">' + link('/', 'Ranking', '▥') +
    (req.user.administrador ? link('/configuracao', 'Lojas e metas', '◎') + link('/usuarios', 'Usuários', '♙') :
      req.user.gerente ? link('/configuracao', 'Metas', '◎') : '') +
    '</nav><form class="logout" method="post" action="/sair">' + token(req) + '<button class="quiet">Sair da conta</button></form>' : '';
  const header = login ? '' : '<header class="topbar"><div class="topbar-inner">' +
    '<a href="/" class="brand"><span class="brand-icon" aria-hidden="true"><img src="' + logo +
    '" alt=""></span><span>Ranking de Vendas <strong>Pro</strong></span></a>' + nav + '</div></header>';
  const footer = '<footer>© ' + new Date().getFullYear() + ' Na Vitrine Tech</footer>';
  res.send('<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">' +
    '<meta name="theme-color" content="#32145f"><title>' + escape(title) + ' | ' + productName +
    '</title><link rel="icon" type="image/svg+xml" href="/assets/favicon.svg"><link rel="stylesheet" href="/assets/style.css"><script src="/assets/interface.js" defer></script></head><body class="' +
    (login ? 'login-page' : 'dashboard-page') + '">' + header + '<main>' + content + '</main>' + footer + '</body></html>');
}

app.use(async (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; form-action 'self'; base-uri 'none'");
  req.session.csrf ??= randomBytes(32).toString('hex');
  if (req.method === 'POST' && req.body?.csrf !== req.session.csrf) return res.sendStatus(403);
  if (req.session.userId) {
    const [[user]] = await pool.execute(
      'SELECT id, administrador, gerente FROM usuario_painel WHERE id = ? AND ativo = TRUE', [req.session.userId]);
    req.user = user;
  }
  if (!req.user && req.path !== '/entrar') return res.redirect('/entrar');
  next();
});

function loginPage(req, res, error = '') {
  page(res, req, 'Entrar', '<section class="login panel" aria-labelledby="login-title">' +
    '<div class="login-brand"><span class="brand-lockup"><img src="' + logo + '" alt="Na Vitrine Tech"></span>' +
    '<h1 id="login-title">' + productName + '</h1>' +
    (production ? '<span class="environment">Ambiente de produção</span>' : '') + '</div>' +
    (error ? message(error) : '') + '<form method="post">' + token(req) +
    field('E-mail', 'email', 'email', 'autocomplete="username" maxlength="254"') +
    '<div class="password-field">' + field('Senha', 'senha', 'password', 'id="login-password" autocomplete="current-password" maxlength="128"') +
    '<button type="button" class="password-toggle" aria-controls="login-password" aria-pressed="false" hidden>Mostrar</button></div>' +
    '<label class="check remember"><input type="checkbox" name="lembrar" value="1">Lembrar-me</label>' +
    '<div class="login-actions"><details><summary>Esqueceu sua senha?</summary>' +
    '<p>Solicite uma nova senha ao administrador da sua conta.</p></details><button>Entrar</button></div></form></section>');
}
app.get('/entrar', (req, res) => req.user ? res.redirect('/') : loginPage(req, res));

const failedLogins = new Map();
const fakeHash = hash(randomBytes(32).toString('hex'));
app.post('/entrar', async (req, res) => {
  const now = Date.now();
  for (const [key, status] of failedLogins) {
    if (status.until < now) failedLogins.delete(key);
  }
  const attempt = failedLogins.get(req.ip) || { count: 0, until: now + 15 * 60 * 1000 };
  if (attempt.count >= 10) return loginPage(req, res.status(429), 'Muitas tentativas. Tente novamente em alguns minutos.');
  const email = typeof req.body.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const password = typeof req.body.senha === 'string' ? req.body.senha : '';
  const [[user]] = await pool.execute(
    'SELECT id, senha_hash FROM usuario_painel WHERE email = ? AND ativo = TRUE', [email]);
  if (password.length > 128 || !matches(password, user?.senha_hash || fakeHash) || !user) {
    attempt.count += 1;
    failedLogins.set(req.ip, attempt);
    return loginPage(req, res.status(401), 'E-mail ou senha inválidos.');
  }
  failedLogins.delete(req.ip);
  await new Promise((resolve, reject) => req.session.regenerate(error => error ? reject(error) : resolve()));
  req.session.userId = user.id;
  if (req.body.lembrar === '1') req.session.cookie.maxAge = 7 * 24 * 60 * 60 * 1000;
  req.session.save(error => error ? res.sendStatus(500) : res.redirect('/'));
});
app.post('/sair', (req, res, next) => req.session.destroy(error => {
  if (error) return next(error);
  res.clearCookie('ranking.sid');
  res.redirect('/entrar');
}));

async function units(user) {
  const [rows] = await pool.execute(
    'SELECT e.id, e.nome, e.codigo FROM estabelecimento e WHERE ? OR EXISTS ' +
    '(SELECT 1 FROM usuario_estabelecimento p WHERE p.estabelecimento_id=e.id AND p.usuario_id=?) ORDER BY e.nome',
    [Boolean(user.administrador), user.id]);
  return rows;
}

const ranking = readFileSync(path.join(__dirname, 'ranking-piloto.sql'), 'utf8')
  .split('WITH vendas AS (')[1];
const rankingSql = ('WITH vendas AS (' + ranking).replaceAll('@inicio', '?').replaceAll('@fim', '?')
  .replace('e.codigo = @unidade', 'e.id = ?');

function dateRange(value, period) {
  const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format();
  const candidate = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(value + 'T00:00:00Z') : null;
  const selected = candidate && Number.isFinite(+candidate) && candidate.toISOString().slice(0, 10) === value ? value : today;
  const start = new Date(selected + 'T00:00:00Z');
  if (period === 'semana') start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7));
  if (period === 'mes') start.setUTCDate(1);
  const end = new Date(start);
  if (period === 'mes') end.setUTCMonth(end.getUTCMonth() + 1);
  else end.setUTCDate(end.getUTCDate() + (period === 'semana' ? 7 : 1));
  return [selected, start.toISOString().slice(0, 10), end.toISOString().slice(0, 10)];
}

app.get('/', async (req, res) => {
  const access = await units(req.user);
  if (!access.length) return page(res, req, 'Ranking', '<h1>Ranking</h1>' + message('Nenhum estabelecimento foi atribuído à sua conta.'));
  const unit = req.query.unidade ? access.find(u => String(u.id) === req.query.unidade) : access[0];
  if (!unit) return res.sendStatus(403);
  const period = ['dia', 'semana', 'mes'].includes(req.query.periodo) ? req.query.periodo : 'dia';
  const [selected, start, end] = dateRange(req.query.data, period);
  const [rows] = await pool.execute(rankingSql, [start, end, start, end, unit.id]);

  const options = access.map(u => '<option value="' + u.id + '"' + (u === unit ? ' selected' : '') + '>' + escape(u.nome) + '</option>');
  const periods = Object.entries({ dia: 'Diário', semana: 'Semanal', mes: 'Mensal' })
    .map(([key, label]) => '<option value="' + key + '"' + (key === period ? ' selected' : '') + '>' + label + '</option>');
  const [[sync]] = await pool.execute('SELECT MAX(ultima_sincronizacao_utc) AS ultima FROM origem WHERE estabelecimento_id=?', [unit.id]);
  const lastSync = sync.ultima ? new Intl.DateTimeFormat('pt-BR', {
    dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo',
  }).format(new Date(sync.ultima.replace(' ', 'T') + 'Z')) : null;
  const total = rows.reduce((sum, row) => sum + Number(row.vendido), 0);
  const goal = rows.reduce((sum, row) => sum + Number(row.meta), 0);
  const attainment = goal > 0 ? number.format(100 * total / goal) + '%' : '—';
  const body = rows.map(r => {
    const percent = Number(r.percentual);
    return '<tr role="row"><td role="cell" class="rank-position"><span class="position' + (Number(r.posicao) === 1 ? ' leading' : '') + '">' + r.posicao +
      '</span></td><th scope="row" role="rowheader" class="rank-name">' + escape(r.nome) +
      '</th><td role="cell" class="rank-stat"><span class="cell-label" aria-hidden="true">Vendas pré-descontos</span>' +
      money.format(r.vendido) + '</td><td role="cell" class="rank-stat"><span class="cell-label" aria-hidden="true">Meta</span>' +
      (r.meta === null ? '—' : money.format(r.meta)) + '</td><td role="cell" class="rank-stat progress-cell">' +
      '<span class="cell-label" aria-hidden="true">Atingimento</span>' +
      (r.percentual === null ? '—' : '<strong>' + number.format(percent) + '%</strong><progress aria-label="Atingimento" max="100" value="' +
        Math.max(0, Math.min(100, percent)) + '"></progress>') + '</td></tr>';
  }).join('');
  page(res, req, 'Ranking', '<section class="ranking-hero"><div><p class="hero-label">Ranking de vendas</p><h1>' +
    escape(unit.nome) + '</h1></div><p class="sync-label" data-ranking-sync>' +
    (lastSync ? 'Última carga · ' + lastSync : 'Aguardando a primeira carga') + '</p></section>' +
    '<form class="filters panel"><label>Estabelecimento<select name="unidade">' + options.join('') + '</select></label>' +
    '<label>Período<select name="periodo">' + periods.join('') + '</select></label>' +
    field('Data de referência', 'data', 'date', 'value="' + selected + '"') + '<button>Consultar</button></form>' +
    '<div class="metrics" data-ranking-metrics><section class="panel metric"><h2>Vendas pré-descontos</h2><strong>' + money.format(total) +
    '</strong></section><section class="panel metric"><h2>Meta do período</h2><strong>' + (goal ? money.format(goal) : '—') +
    '</strong></section><section class="panel metric"><h2>Atingimento da equipe</h2><strong>' + attainment +
    '</strong></section></div><section class="panel ranking-table"><h2>Desempenho por vendedor</h2>' +
    '<div class="table"><table class="responsive-table rank-grid" role="table" aria-label="Desempenho por vendedor">' +
    '<thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader">Posição</th><th scope="col" role="columnheader">Vendedor</th>' +
    '<th scope="col" role="columnheader">Vendas pré-descontos</th><th scope="col" role="columnheader">Meta</th>' +
    '<th scope="col" role="columnheader">Atingimento</th></tr></thead><tbody role="rowgroup" data-ranking-rows>' +
    (body || '<tr role="row"><td role="cell" class="table-empty" colspan="5">Nenhum vendedor ativo foi sincronizado.</td></tr>') +
    '</tbody></table></div></section>');
});

app.use('/usuarios', (req, res, next) => req.user.administrador ? next() : res.sendStatus(403));
const roles = { dono: 'Dono', gerente: 'Gerente', normal: 'Normal' };
const roleField = role => '<label>Perfil<select name="perfil">' + Object.entries(roles).map(([value, label]) =>
  '<option value="' + value + '"' + (role === value ? ' selected' : '') + '>' + label + '</option>').join('') + '</select></label>';
app.get('/usuarios', async (req, res) => {
  const access = await units(req.user);
  const [users] = await pool.execute('SELECT id, email, ativo, administrador, gerente FROM usuario_painel WHERE id<>? ORDER BY email', [req.user.id]);
  const [grants] = await pool.query('SELECT usuario_id, estabelecimento_id FROM usuario_estabelecimento');
  const checkboxes = ids => '<fieldset><legend>Estabelecimentos</legend>' + access.map(u =>
    '<label class="check"><input type="checkbox" name="unidades" value="' + u.id + '"' +
    (ids.includes(u.id) ? ' checked' : '') + '>' + escape(u.nome) + '</label>').join('') + '</fieldset>';
  const forms = users.map(user => '<details class="account-card" data-user-card><summary><span class="account-email">' +
    escape(user.email) + '</span><span class="account-state ' + (user.ativo ? 'is-active">Ativo' : '">Inativo') +
    '</span></summary><form method="post" action="/usuarios/' + user.id + '">' +
    token(req) + roleField(user.administrador ? 'dono' : user.gerente ? 'gerente' : 'normal') +
    checkboxes(grants.filter(g => g.usuario_id === user.id).map(g => g.estabelecimento_id)) +
    '<label class="check"><input type="checkbox" name="ativo" value="1"' + (user.ativo ? ' checked' : '') + '>Acesso ativo</label>' +
    '<label>Nova senha (opcional)<input type="password" name="senha" minlength="12" maxlength="128" autocomplete="new-password"></label><button>Salvar acesso</button></form></details>').join('');
  page(res, req, 'Usuários', '<div class="screen-title"><h1>Usuários</h1><p>Gerencie as contas e o acesso de cada estabelecimento.</p></div>' +
    (req.query.salvo === '1' ? message('Acesso salvo.') : '') + '<div class="user-layout">' +
    '<section class="panel account-list"><h2>Contas cadastradas</h2>' +
    (forms ? '<label class="account-search" hidden>Buscar por e-mail<input type="search" name="busca" placeholder="Buscar e-mail"></label>' + forms +
      '<p class="empty-state" data-no-results hidden>Nenhuma conta encontrada.</p>' : '<p class="empty-state">Nenhuma conta de loja cadastrada.</p>') + '</section>' +
    '<form method="post" action="/usuarios" class="panel account-create">' + token(req) + '<h2>Novo usuário</h2>' +
    field('E-mail', 'email', 'email', 'maxlength="254"') + field('Senha inicial', 'senha', 'password', 'minlength="12" maxlength="128" autocomplete="new-password"') +
    roleField('normal') + checkboxes([]) + '<button>Criar usuário</button></form></div>');
});

async function saveUser(req, res) {
  const userId = req.params.id;
  const { email, senha, ativo, perfil } = req.body;
  if (String(req.user.id) === userId) return res.sendStatus(403);
  if (typeof perfil !== 'string' || !Object.hasOwn(roles, perfil)) return res.sendStatus(400);
  if (typeof senha !== 'string' || (!userId || senha) && (senha.length < 12 || senha.length > 128) ||
      !userId && (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) || email.length > 254)) {
    return page(res.status(400), req, 'Usuários', message('Confira o e-mail e informe uma senha de 12 a 128 caracteres.'));
  }
  const allowed = new Set((await units(req.user)).map(unit => String(unit.id)));
  const choices = [...new Set([req.body.unidades ?? []].flat())];
  if (choices.some(id => !allowed.has(id))) return res.sendStatus(400);
  const db = await pool.getConnection();
  try {
    await db.beginTransaction();
    const [owners] = await db.execute('SELECT id FROM usuario_painel WHERE administrador=TRUE AND ativo=TRUE ORDER BY id FOR UPDATE');
    if (!owners.some(owner => String(owner.id) === String(req.user.id))) return res.sendStatus(403);
    const privileges = [perfil === 'dono', perfil === 'gerente'];
    let id = userId;
    if (id) {
      const [[target]] = await db.execute('SELECT id FROM usuario_painel WHERE id=? FOR UPDATE', [id]);
      if (!target) return res.sendStatus(404);
      await db.execute('UPDATE usuario_painel SET ativo=?, administrador=?, gerente=? WHERE id=?', [ativo === '1', ...privileges, id]);
      if (senha) await db.execute('UPDATE usuario_painel SET senha_hash=? WHERE id=?', [hash(senha), id]);
      await db.execute('DELETE FROM usuario_estabelecimento WHERE usuario_id=?', [id]);
    } else {
      const [created] = await db.execute('INSERT INTO usuario_painel (email, senha_hash, administrador, gerente) VALUES (?, ?, ?, ?)',
        [email.trim().toLowerCase(), hash(senha), ...privileges]);
      id = created.insertId;
    }
    for (const unitId of choices) {
      await db.execute('INSERT INTO usuario_estabelecimento (usuario_id, estabelecimento_id) VALUES (?, ?)', [id, unitId]);
    }
    await db.commit();
    res.redirect('/usuarios?salvo=1');
  } catch (error) {
    if (error.code !== 'ER_DUP_ENTRY') throw error;
    page(res.status(409), req, 'Usuários', message('Já existe um cadastro para esse e-mail.'));
  } finally {
    try { await db.rollback(); } finally { db.release(); }
  }
}
app.post('/usuarios', saveUser);
app.post('/usuarios/:id', saveUser);

require('./configuracao.cjs')(app, { pool, page, units, escape, token, message, money });

app.use((error, req, res, next) => {
  console.error(error.code || error.name);
  res.status(500).send('Não foi possível carregar o painel.');
});
if (require.main === module) app.listen(Number(process.env.PORT || 3000), process.env.LISTEN_HOST || '127.0.0.1');
module.exports = app;
module.exports.app = app;
module.exports.pool = pool;






