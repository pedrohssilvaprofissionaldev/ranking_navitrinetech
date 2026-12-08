-- Atualiza bancos existentes. Pode ser reaplicado sem redefinir participantes.
SET @ddl = IF(
    EXISTS(SELECT 1 FROM information_schema.columns
           WHERE table_schema = DATABASE() AND table_name = 'usuario_painel' AND column_name = 'gerente'),
    'SELECT 1',
    'ALTER TABLE usuario_painel ADD COLUMN gerente BOOLEAN NOT NULL DEFAULT FALSE'
);
PREPARE migration FROM @ddl;
EXECUTE migration;
DEALLOCATE PREPARE migration;

SET @ddl = IF(
    EXISTS(SELECT 1 FROM information_schema.columns
           WHERE table_schema = DATABASE() AND table_name = 'operador' AND column_name = 'participa_meta'),
    'SELECT 1',
    'ALTER TABLE operador ADD COLUMN participa_meta BOOLEAN DEFAULT NULL'
);
PREPARE migration FROM @ddl;
EXECUTE migration;
DEALLOCATE PREPARE migration;

UPDATE operador SET participa_meta = (tipo = 'L' AND ativo AND consta_na_origem)
WHERE participa_meta IS NULL;
ALTER TABLE operador MODIFY COLUMN participa_meta BOOLEAN NOT NULL DEFAULT FALSE;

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
