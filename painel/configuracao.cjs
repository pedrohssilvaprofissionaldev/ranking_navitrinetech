function monthDays(month, weekdays) {
  const result = [];
  const date = new Date(month + '-01T00:00:00Z');
  while (date.toISOString().startsWith(month)) {
    if (weekdays.has(String(date.getUTCDay()))) result.push(date.toISOString().slice(0, 10));
    date.setUTCDate(date.getUTCDate() + 1);
  }
  return result;
}

function moneyToCents(value) {
  if (typeof value !== 'string' || !/^\d{1,11}(?:\.\d{1,2})?$/.test(value)) return null;
  const [whole, fraction = ''] = value.split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
}

function split(total, count, index) {
  return Math.floor(total / count) + Number(index < total % count);
}

const operatorsSql = `SELECT o.origem_id, o.numero, o.nome, o.tipo, o.ativo, o.participa_meta
  FROM origem r JOIN operador o ON o.origem_id=r.id
  WHERE r.estabelecimento_id=? AND o.tipo IN ('L', 'C') AND o.consta_na_origem=TRUE
  ORDER BY o.origem_id, o.numero`;
const participates = operator => operator.ativo && operator.participa_meta;

module.exports = function configure(app, { pool, page, units, escape, token, message, money }) {
  const weeks = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
  const isoMonth = value => typeof value === 'string' && /^20\d{2}-(0[1-9]|1[0-2])$/.test(value);
  const currentMonth = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' }).format().slice(0, 7);
  const findUnit = async (req, id) => (await units(req.user)).find(unit => String(unit.id) === id);
  const configLink = (unit, month) => '/configuracao?loja=' + unit + '&mes=' + month;
  const feedback = (req, res, text, status = 400) =>
    page(res.status(status), req, 'Configuração', '<h1>Configuração</h1>' + message(text) + '<a class="text-link" href="/configuracao">Voltar à configuração</a>');

  app.use('/configuracao', (req, res, next) =>
    req.user.administrador || req.user.gerente ? next() : res.sendStatus(403));
  app.use('/configuracao/lojas', (req, res, next) => req.user.administrador ? next() : res.sendStatus(403));
  app.get('/configuracao', async (req, res) => {
    const owner = Boolean(req.user.administrador);
    const title = owner ? 'Lojas e metas' : 'Metas';
    const shops = await units(req.user);
    const selected = req.query.loja ? shops.find(unit => String(unit.id) === req.query.loja) : shops[0];
    if (req.query.loja && !selected) return res.sendStatus(404);
    const month = isoMonth(req.query.mes) ? req.query.mes : currentMonth();
    const add = owner ? '<details class="panel add-store"><summary>Cadastrar loja</summary><form class="form-grid" method="post" action="/configuracao/lojas">' +
      token(req) + '<label>Nome da loja<input name="nome" required maxlength="100" placeholder="Nome do estabelecimento"></label>' +
      '<label>Código da loja<input name="codigo" required maxlength="64" pattern="[a-z0-9]+(?:-[a-z0-9]+)*" placeholder="exemplo-loja"></label>' +
      '<button>Criar loja</button></form></details>' : '';
    if (!selected) return page(res, req, title, '<h1>' + title + '</h1>' + (owner ? add : message('Nenhum estabelecimento foi atribuído à sua conta.')));
    const unit = selected.id;
    const start = month + '-01';
    const [sources] = owner ? await pool.execute('SELECT codigo FROM origem WHERE estabelecimento_id=? ORDER BY codigo', [unit]) : [[]];
    const [[goal]] = await pool.execute('SELECT valor FROM meta_mensal WHERE estabelecimento_id=? AND mes=?', [unit, start]);
    const [operators] = await pool.execute(operatorsSql, [unit]);
    const [targets] = await pool.execute(`SELECT origem_id, operador_numero, SUM(valor) AS valor
      FROM meta_diaria_operador WHERE estabelecimento_id=? AND mes=? GROUP BY origem_id, operador_numero`, [unit, start]);
    const [calendar] = await pool.execute(`SELECT DISTINCT DAYOFWEEK(data_meta)-1 AS dia
      FROM meta_diaria_operador WHERE estabelecimento_id=? AND mes=?`, [unit, start]);
    const selectedDays = new Set(calendar.map(row => Number(row.dia)));
    const options = shops.map(shop => '<option value="' + shop.id + '"' + (shop.id === unit ? ' selected' : '') + '>' + escape(shop.nome) + '</option>').join('');
    const cards = owner ? '<section class="panel"><h2>Dados da loja</h2><form class="form-grid" method="post" action="/configuracao/lojas/' + unit + '">' +
      token(req) + '<label>Nome de exibição<input name="nome" required maxlength="100" value="' + escape(selected.nome) + '"></label><button>Salvar nome</button></form>' +
      '<p class="technical">Configuração do agente <code>ESTABELECIMENTO=' + escape(selected.codigo) + '</code> ' +
      sources.map(source => '<code>ORIGEM=' + escape(source.codigo) + '</code>').join(' ') + '</p></section>' : '';
    const operatorRows = operators.map(operator => {
      const key = operator.origem_id + ':' + operator.numero;
      const target = targets.find(row => row.origem_id === operator.origem_id && row.operador_numero === operator.numero);
      return '<tr role="row"><th scope="row" role="rowheader" class="seller-name">' + escape(operator.nome) +
        ' <small>(' + escape(operator.tipo) + (operator.ativo ? '' : ', inativo') + ')</small>' +
        '</th><td role="cell"><span class="cell-label" aria-hidden="true">Meta no mês</span>' + (target ? money.format(target.valor) : '—') +
        '</td><td role="cell" class="seller-action"><form method="post" action="/configuracao/vendedores">' + token(req) +
        '<input type="hidden" name="loja" value="' + unit + '"><input type="hidden" name="mes" value="' + month +
        '"><input type="hidden" name="vendedor" value="' + key + '"><button class="secondary" name="participa_meta" value="' +
        (operator.participa_meta ? '0">Retirar da meta' : '1">Incluir na meta') + '</button>' +
        (owner ? '<button class="secondary" name="ativo" value="' + (operator.ativo ? '0">Desativar' : '1">Ativar') + '</button>' : '') +
        '</form></td></tr>';
    }).join('');
    const days = weeks.map((day, index) => '<label class="day-option"><input type="checkbox" name="dias" value="' + index + '"' +
      (!calendar.length || selectedDays.has(index) ? ' checked' : '') + '><span>' + day + '</span></label>').join('');
    const participantCount = operators.filter(participates).length;
    const goalForm = '<section class="panel"><h2>Meta mensal da loja</h2><form class="settings-form" method="post" action="/configuracao/metas">' +
      token(req) + '<input type="hidden" name="loja" value="' + unit + '"><input type="hidden" name="mes" value="' + month + '">' +
      '<label>Valor da meta (R$)<input name="valor" type="number" min="0.01" step="0.01" max="99999999999.99" required value="' + escape(goal?.valor) + '"></label>' +
      '<fieldset class="day-options"><legend>Dias de funcionamento</legend>' + days + '</fieldset>' +
      '<p class="technical">Operadores ativos incluídos no rateio: ' + participantCount + '. Para atualizar o mês após alterar os participantes, salve a meta novamente.</p>' +
      '<button' + (!participantCount ? ' disabled' : '') + '>Salvar e ratear meta</button></form></section>';
    page(res, req, title, '<div class="screen-title"><h1>' + title + '</h1></div>' +
      (req.query.salvo === '1' ? message('Configuração salva.') : '') +
      '<form class="panel configuration-filter" method="get"><label>Estabelecimento<select name="loja">' + options +
      '</select></label><label>Mês de referência<input type="month" name="mes" placeholder="AAAA-MM" ' +
      'pattern="[0-9]{4}-(0[1-9]|1[0-2])" title="Formato AAAA-MM" value="' + month +
      '" required></label><button>Consultar</button></form>' + add + '<div class="settings-grid">' + cards + goalForm + '</div>' +
      '<section class="panel"><h2>Metas por operador</h2><div class="table">' +
      '<table class="responsive-table seller-grid" role="table" aria-label="Metas por operador"><thead role="rowgroup"><tr role="row">' +
      '<th scope="col" role="columnheader">Operador</th><th scope="col" role="columnheader">Meta no mês</th>' +
      '<th scope="col" role="columnheader">Participação na meta</th></tr></thead><tbody role="rowgroup">' +
      (operatorRows || '<tr role="row"><td role="cell" class="table-empty" colspan="3">Aguardando o primeiro envio de operadores pelo agente.</td></tr>') +
      '</tbody></table></div></section>');
  });

  app.post('/configuracao/lojas', async (req, res) => {
    const { nome, codigo } = req.body;
    if (typeof nome !== 'string' || !nome.trim() || nome.trim().length > 100 ||
        typeof codigo !== 'string' || codigo.length > 64 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(codigo)) {
      return feedback(req, res, 'Confira o nome e use um código com letras minúsculas, números ou hífens.');
    }
    const db = await pool.getConnection();
    try {
      await db.beginTransaction();
      const [shop] = await db.execute('INSERT INTO estabelecimento (codigo,nome) VALUES (?,?)', [codigo, nome.trim()]);
      await db.execute("INSERT INTO origem (estabelecimento_id,codigo) VALUES (?,'netuno')", [shop.insertId]);
      await db.commit();
      res.redirect(configLink(shop.insertId, currentMonth()) + '&salvo=1');
    } catch (error) {
      if (error.code !== 'ER_DUP_ENTRY') throw error;
      feedback(req, res, 'Esse código já está em uso.', 409);
    } finally {
      try { await db.rollback(); } finally { db.release(); }
    }
  });

  app.post('/configuracao/lojas/:id', async (req, res) => {
    const unit = await findUnit(req, req.params.id);
    if (!unit) return res.sendStatus(404);
    const name = req.body.nome;
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 100) return feedback(req, res, 'Informe o nome da loja.');
    await pool.execute('UPDATE estabelecimento SET nome=? WHERE id=?', [name.trim(), unit.id]);
    res.redirect(configLink(unit.id, currentMonth()) + '&salvo=1');
  });

  app.post('/configuracao/vendedores', async (req, res) => {
    const { loja, mes, vendedor, ativo, participa_meta } = req.body;
    if (ativo !== undefined && !req.user.administrador) return res.sendStatus(403);
    const unit = await findUnit(req, loja);
    if (!unit) return res.sendStatus(404);
    const changesStatus = ativo !== undefined;
    if (changesStatus && participa_meta !== undefined || !isoMonth(mes) || typeof vendedor !== 'string' ||
        !/^\d+:-?\d+$/.test(vendedor) || !['0','1'].includes(changesStatus ? ativo : participa_meta)) return res.sendStatus(400);
    const [origin, number] = vendedor.split(':');
    const column = changesStatus ? 'ativo' : 'participa_meta';
    const [result] = await pool.execute(`UPDATE operador o JOIN origem r ON r.id=o.origem_id SET o.${column}=?
      WHERE r.estabelecimento_id=? AND o.origem_id=? AND o.numero=? AND o.tipo IN ('L', 'C') AND o.consta_na_origem=TRUE`,
    [Number(req.body[column]), unit.id, origin, number]);
    if (!result.affectedRows) return res.sendStatus(404);
    res.redirect(configLink(unit.id, mes) + '&salvo=1');
  });

  app.post('/configuracao/metas', async (req, res) => {
    const { loja, mes, valor } = req.body;
    const unit = await findUnit(req, loja);
    if (!unit) return res.sendStatus(404);
    const cents = moneyToCents(valor);
    if (!isoMonth(mes) || !cents) return feedback(req, res, 'Informe um mês e uma meta válida maior que zero.');
    const days = monthDays(mes, new Set([req.body.dias ?? []].flat()));
    if (!days.length) return feedback(req, res, 'Selecione pelo menos um dia de funcionamento.');
    const start = mes + '-01';
    const db = await pool.getConnection();
    try {
      await db.beginTransaction();
      await db.execute('SELECT id FROM estabelecimento WHERE id=? FOR UPDATE', [unit.id]);
      const [operators] = await db.execute(operatorsSql + ' FOR UPDATE', [unit.id]);
      const participants = operators.filter(participates);
      if (!participants.length) return feedback(req, res, 'Inclua pelo menos um operador ativo na meta.');
      await db.execute(`INSERT INTO meta_mensal (estabelecimento_id,mes,valor) VALUES (?,?,?)
        ON DUPLICATE KEY UPDATE valor=VALUES(valor)`, [unit.id, start, (cents / 100).toFixed(2)]);
      await db.execute('DELETE FROM meta_diaria_operador WHERE estabelecimento_id=? AND mes=?', [unit.id, start]);
      const rows = participants.flatMap((operator, index) => {
        const share = split(cents, participants.length, index);
        return days.map((day, dayIndex) => [unit.id, start, day, operator.origem_id, operator.numero,
          (split(share, days.length, dayIndex) / 100).toFixed(2)]);
      });
      for (let offset = 0; offset < rows.length; offset += 500) {
        await db.query('INSERT INTO meta_diaria_operador (estabelecimento_id,mes,data_meta,origem_id,operador_numero,valor) VALUES ?',
          [rows.slice(offset, offset + 500)]);
      }
      await db.commit();
      res.redirect(configLink(unit.id, mes) + '&salvo=1');
    } finally {
      try { await db.rollback(); } finally { db.release(); }
    }
  });
};
