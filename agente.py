import argparse
from contextlib import closing
from datetime import date, datetime, time as clock_time, timedelta
import logging
from logging.handlers import RotatingFileHandler
import os
from pathlib import Path
import time

import fdb
import mysql.connector


SQL = Path(__file__).resolve().parent / "sql"


def synchronize(start, end):
    target = mysql.connector.connect(
        host=os.environ["MYSQL_HOST"],
        port=int(os.getenv("MYSQL_PORT", "3306")),
        database=os.environ["MYSQL_DATABASE"],
        user=os.environ["MYSQL_USER"],
        password=os.environ["MYSQL_PASSWORD"],
        ssl_ca=os.getenv("MYSQL_SSL_CA"),
        ssl_verify_cert=True,
        ssl_verify_identity=True,
        connection_timeout=10,
    )
    with closing(target), closing(target.cursor()) as out:
        out.execute(
            """SELECT r.id FROM origem r JOIN estabelecimento e ON e.id = r.estabelecimento_id
               WHERE e.codigo = %s AND r.codigo = %s FOR UPDATE""",
            (os.environ["ESTABELECIMENTO"], os.environ["ORIGEM"]),
        )
        row = out.fetchone()
        if row is None:
            raise ValueError("Origem ainda nao cadastrada no MySQL.")
        origin, = row
        with closing(fdb.connect(
            dsn=os.environ["FB_DSN"],
            user=os.environ["FB_USER"],
            password=os.getenv("FB_PASSWORD", ""),
            charset=os.getenv("FB_CHARSET", "UTF8"),
            fb_library_name=os.getenv("FB_CLIENT_LIBRARY"),
        )) as source:
            transaction = fdb.TPB()
            transaction.access_mode = fdb.isc_tpb_read
            transaction.isolation_level = fdb.isc_tpb_concurrency
            source.begin(transaction)
            with closing(source.cursor()) as incoming:
                incoming.execute((SQL / "firebird-operadores.sql").read_text())
                operators = incoming.fetchall()
                out.execute("UPDATE operador SET consta_na_origem = FALSE WHERE origem_id = %s", (origin,))
                out.executemany(
                    """INSERT INTO operador (origem_id, numero, nome, tipo, consta_na_origem)
                       VALUES (%s, %s, %s, %s, TRUE)
                       ON DUPLICATE KEY UPDATE nome = VALUES(nome), tipo = VALUES(tipo),
                                               consta_na_origem = TRUE""",
                    [(origin, *operator) for operator in operators],
                )
                bounds = tuple(datetime.combine(day, clock_time.min) for day in (start, end))
                incoming.execute((SQL / "firebird-itens.sql").read_text(), bounds)
                out.execute(
                    "DELETE FROM item_venda WHERE origem_id = %s AND data_movimento >= %s AND data_movimento < %s",
                    (origin, start, end),
                )
                count = 0
                while batch := incoming.fetchmany(500):
                    out.executemany(
                        """INSERT INTO item_venda
                           (origem_id, num_controle, sequencial, data_movimento, status_conta,
                            status_item, garcom, operacao, quantidade_assinada, preco_assinado,
                            desconto_item, cancela, desconto_conta)
                           VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
                           ON DUPLICATE KEY UPDATE data_movimento = VALUES(data_movimento),
                            status_conta = VALUES(status_conta), status_item = VALUES(status_item),
                            garcom = VALUES(garcom), operacao = VALUES(operacao),
                            quantidade_assinada = VALUES(quantidade_assinada), preco_assinado = VALUES(preco_assinado),
                            desconto_item = VALUES(desconto_item), cancela = VALUES(cancela),
                            desconto_conta = VALUES(desconto_conta)""",
                        [(origin, *item) for item in batch],
                    )
                    count += len(batch)
        out.execute("UPDATE origem SET ultima_sincronizacao_utc = UTC_TIMESTAMP() WHERE id = %s", (origin,))
        target.commit()
    logging.info("%s a %s (fim exclusivo) | %d operadores, %d itens", start, end, len(operators), count)


def main(argv=None):
    parser = argparse.ArgumentParser(description="Sincroniza o Firebird Netuno com MySQL.")
    parser.add_argument("--inicio", type=date.fromisoformat)
    parser.add_argument("--fim", type=date.fromisoformat, help="Data final exclusiva.")
    parser.add_argument("--uma-vez", action="store_true", help="Executa um ciclo e encerra.")
    args = parser.parse_args(argv)
    if args.inicio or args.fim:
        if not (args.inicio and args.fim and args.inicio < args.fim):
            parser.error("Informe --inicio e --fim, com inicio anterior ao fim.")
        synchronize(args.inicio, args.fim)
        return

    days = int(os.getenv("SYNC_DAYS", "7"))
    interval = int(os.getenv("SYNC_SECONDS", "300"))
    if days < 1 or interval < 1:
        parser.error("SYNC_DAYS e SYNC_SECONDS precisam ser positivos.")
    while True:
        try:
            today = date.today()
            synchronize(today - timedelta(days=days - 1), today + timedelta(days=1))
        except (fdb.Error, mysql.connector.Error, OSError, ValueError) as error:
            logging.error("Falha na sincronizacao (%s). Codigo: %s.", type(error).__name__, getattr(error, "errno", None))
            if args.uma_vez:
                return 1
        if args.uma_vez:
            return 0
        time.sleep(interval)


if __name__ == "__main__":
    handlers = [logging.StreamHandler()]
    if log_path := os.getenv("SYNC_LOG"):
        handlers.append(RotatingFileHandler(log_path, maxBytes=1_000_000, backupCount=3, encoding="utf-8"))
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s", handlers=handlers)
    raise SystemExit(main())

