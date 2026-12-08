CREATE TABLE IF NOT EXISTS usuario_painel (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    email VARCHAR(254) NOT NULL UNIQUE,
    senha_hash VARCHAR(255) NOT NULL,
    administrador BOOLEAN NOT NULL DEFAULT FALSE,
    gerente BOOLEAN NOT NULL DEFAULT FALSE,
    ativo BOOLEAN NOT NULL DEFAULT TRUE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS usuario_estabelecimento (
    usuario_id BIGINT UNSIGNED NOT NULL,
    estabelecimento_id BIGINT UNSIGNED NOT NULL,
    PRIMARY KEY (usuario_id, estabelecimento_id),
    FOREIGN KEY (usuario_id) REFERENCES usuario_painel(id),
    FOREIGN KEY (estabelecimento_id) REFERENCES estabelecimento(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS sessao_painel (
    session_id VARCHAR(128) COLLATE utf8mb4_bin NOT NULL PRIMARY KEY,
    expires INT UNSIGNED NOT NULL,
    data MEDIUMTEXT COLLATE utf8mb4_bin,
    INDEX (expires)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
