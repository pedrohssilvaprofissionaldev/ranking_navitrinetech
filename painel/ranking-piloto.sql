-- Choose inclusive start and exclusive end. Use Monday as the weekly start.
SET @unidade = 'levissimo';
SET @inicio = '2026-11-01';
SET @fim = '2026-12-01';

WITH vendas AS (
    SELECT origem_id, operador_numero, SUM(valor_pre_descontos) AS vendido
    FROM vendas_diarias_piloto
    WHERE data_movimento >= @inicio AND data_movimento < @fim
    GROUP BY origem_id, operador_numero
), metas AS (
    SELECT origem_id, operador_numero, SUM(valor) AS meta
    FROM meta_diaria_operador
    WHERE data_meta >= @inicio AND data_meta < @fim
    GROUP BY origem_id, operador_numero
), desempenho AS (
    SELECT o.origem_id, o.numero, o.nome, COALESCE(v.vendido, 0) AS vendido, m.meta,
           ROUND(100 * COALESCE(v.vendido, 0) / NULLIF(m.meta, 0), 2) AS percentual
    FROM estabelecimento e
    JOIN origem r ON r.estabelecimento_id = e.id
    JOIN operador o ON o.origem_id = r.id
    LEFT JOIN vendas v ON v.origem_id = o.origem_id AND v.operador_numero = o.numero
    LEFT JOIN metas m ON m.origem_id = o.origem_id AND m.operador_numero = o.numero
    WHERE e.codigo = @unidade AND o.tipo IN ('L', 'C') AND o.ativo = TRUE AND o.consta_na_origem = TRUE
)
SELECT DENSE_RANK() OVER (ORDER BY percentual DESC, vendido DESC) AS posicao,
       origem_id, numero, nome, vendido, meta, percentual
FROM desempenho
ORDER BY posicao, origem_id, numero;
