CREATE TABLE IF NOT EXISTS origem_firebird (
    origem_id BIGINT UNSIGNED PRIMARY KEY,
    identidade CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL UNIQUE,
    FOREIGN KEY (origem_id) REFERENCES origem(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
