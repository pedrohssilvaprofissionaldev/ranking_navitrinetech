CREATE TABLE IF NOT EXISTS estabelecimento (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    codigo VARCHAR(64) NOT NULL UNIQUE,
    nome VARCHAR(100) NOT NULL,
    fuso VARCHAR(64) NOT NULL DEFAULT 'America/Sao_Paulo'
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS origem (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    estabelecimento_id BIGINT UNSIGNED NOT NULL,
    codigo VARCHAR(64) NOT NULL,
    ultima_sincronizacao_utc DATETIME NULL,
    UNIQUE KEY (estabelecimento_id, codigo),
    UNIQUE KEY (estabelecimento_id, id),
    FOREIGN KEY (estabelecimento_id) REFERENCES estabelecimento(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS operador (
    origem_id BIGINT UNSIGNED NOT NULL,
    numero INT NOT NULL,
    nome VARCHAR(100) NOT NULL,
    tipo CHAR(1) NOT NULL,
    consta_na_origem BOOLEAN NOT NULL DEFAULT TRUE,
    ativo BOOLEAN NOT NULL DEFAULT TRUE,
    participa_meta BOOLEAN NOT NULL DEFAULT FALSE,
    PRIMARY KEY (origem_id, numero),
    FOREIGN KEY (origem_id) REFERENCES origem(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS item_venda (
    origem_id BIGINT UNSIGNED NOT NULL,
    num_controle INT NOT NULL,
    sequencial INT NOT NULL,
    data_movimento DATE NOT NULL,
    status_conta INT NULL,
    status_item INT NULL,
    garcom INT NULL,
    operacao VARCHAR(2) NULL,
    quantidade_assinada DECIMAL(18,4) NULL,
    preco_assinado DECIMAL(18,4) NULL,
    desconto_item DECIMAL(18,2) NULL,
    cancela DECIMAL(18,4) NULL,
    desconto_conta DECIMAL(18,2) NULL,
    PRIMARY KEY (origem_id, num_controle, sequencial),
    KEY (origem_id, data_movimento, garcom),
    FOREIGN KEY (origem_id) REFERENCES origem(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS meta_mensal (
    estabelecimento_id BIGINT UNSIGNED NOT NULL,
    mes DATE NOT NULL,
    valor DECIMAL(18,2) NOT NULL,
    PRIMARY KEY (estabelecimento_id, mes),
    FOREIGN KEY (estabelecimento_id) REFERENCES estabelecimento(id),
    CHECK (DAYOFMONTH(mes) = 1 AND valor >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS meta_diaria_operador (
    estabelecimento_id BIGINT UNSIGNED NOT NULL,
    mes DATE NOT NULL,
    data_meta DATE NOT NULL,
    origem_id BIGINT UNSIGNED NOT NULL,
    operador_numero INT NOT NULL,
    valor DECIMAL(18,2) NOT NULL,
    PRIMARY KEY (estabelecimento_id, data_meta, origem_id, operador_numero),
    FOREIGN KEY (estabelecimento_id, mes) REFERENCES meta_mensal(estabelecimento_id, mes),
    FOREIGN KEY (estabelecimento_id, origem_id) REFERENCES origem(estabelecimento_id, id),
    FOREIGN KEY (origem_id, operador_numero) REFERENCES operador(origem_id, numero),
    CHECK (data_meta >= mes AND data_meta < DATE_ADD(mes, INTERVAL 1 MONTH) AND valor >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE OR REPLACE VIEW vendas_diarias_piloto AS
SELECT r.estabelecimento_id, v.origem_id, v.garcom AS operador_numero, v.data_movimento,
       SUM(CASE v.operacao
           WHEN 'CA' THEN -ROUND(ABS(v.quantidade_assinada * v.preco_assinado), 2)
           WHEN 'IN' THEN ROUND(v.quantidade_assinada * v.preco_assinado, 2)
       END) AS valor_pre_descontos
FROM item_venda v
JOIN origem r ON r.id = v.origem_id
JOIN operador o ON o.origem_id = v.origem_id AND o.numero = v.garcom
WHERE v.status_conta = 2 AND v.status_item = 2 AND v.operacao IN ('IN', 'CA')
  AND o.tipo IN ('L', 'C') AND o.ativo = TRUE AND o.consta_na_origem = TRUE
GROUP BY r.estabelecimento_id, v.origem_id, v.garcom, v.data_movimento;

