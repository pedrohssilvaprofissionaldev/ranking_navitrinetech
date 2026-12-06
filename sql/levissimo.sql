INSERT INTO estabelecimento (codigo, nome)
VALUES ('levissimo', 'Levissimo')
ON DUPLICATE KEY UPDATE codigo = codigo;

INSERT INTO origem (estabelecimento_id, codigo)
SELECT id, 'netuno' FROM estabelecimento WHERE codigo = 'levissimo'
ON DUPLICATE KEY UPDATE origem.codigo = origem.codigo;
