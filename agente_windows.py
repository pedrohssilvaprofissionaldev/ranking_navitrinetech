import argparse
import base64
from contextlib import closing
import ctypes
from ctypes import wintypes
from getpass import getpass
import hashlib
import json
import logging
from logging.handlers import RotatingFileHandler
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import unicodedata

import fdb
import mysql.connector

import agente


DATA = Path(__file__).resolve().parent
STATE = Path(os.environ["LOCALAPPDATA"]) / "RankingVendasPro"
DATABASE = r"C:\MvarandasTecnologia\Database\NETUNO.FDB"
HOST = "srv719.hstgr.io"
MYSQL_DATABASE = "u865139100_ranking_db"
LOJA_CODE = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*")


class InstallError(Exception):
    pass


class DataBlob(ctypes.Structure):
    _fields_ = [("size", wintypes.DWORD), ("data", ctypes.POINTER(ctypes.c_ubyte))]


def dpapi(data, decrypt=False):
    raw = (ctypes.c_ubyte * len(data)).from_buffer_copy(data)
    source = DataBlob(len(data), raw)
    target = DataBlob()
    crypt = ctypes.WinDLL("crypt32", use_last_error=True)
    convert = crypt.CryptUnprotectData if decrypt else crypt.CryptProtectData
    if not convert(ctypes.byref(source), None, None, None, None, 1, ctypes.byref(target)):
        raise ctypes.WinError(ctypes.get_last_error())
    try:
        return ctypes.string_at(target.data, target.size)
    finally:
        local_free = ctypes.WinDLL("kernel32").LocalFree
        local_free.argtypes = [ctypes.c_void_p]
        local_free.restype = ctypes.c_void_p
        local_free(target.data)


def normalize(name):
    ascii_name = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]", "", ascii_name.lower())


def detect(config, client):
    try:
        connection = fdb.connect(
            dsn=config["FB_DSN"], user=config["FB_USER"], password=config["FB_PASSWORD"],
            charset="UTF8", fb_library_name=str(client),
        )
        with closing(connection), closing(connection.cursor()) as cursor:
            transaction = fdb.TPB()
            transaction.access_mode = fdb.isc_tpb_read
            transaction.isolation_level = fdb.isc_tpb_concurrency
            connection.begin(transaction)
            cursor.execute("""
                SELECT COALESCE(NULLIF(TRIM(e.FANTASIA), ''), NULLIF(TRIM(l.NOME), ''),
                                NULLIF(TRIM(e.RAZAO), '')), e.CNPJ
                FROM TBESTABELECIMENTO e LEFT JOIN TBLOJA l ON l.LOJA = e.LOJA
            """)
            rows = cursor.fetchmany(2)
    except fdb.Error as error:
        raise InstallError("Falha ao ler o cadastro no Firebird. Confira o serviço, o caminho e o usuário de leitura.") from error
    if len(rows) != 1:
        raise InstallError("O Firebird precisa identificar uma única loja. Bases sem cadastro ou com múltiplas lojas exigem configuração específica.")
    name, tax_id = rows[0]
    digits = re.sub(r"[^0-9]", "", tax_id or "")
    if not name or len(digits) != 14 or len(set(digits)) == 1:
        raise InstallError("O cadastro fiscal precisa ter nome e CNPJ para vincular esta origem com segurança.")
    return name, hashlib.sha256(("NETUNO:" + digits).encode()).hexdigest()


def open_cloud(config):
    return mysql.connector.connect(
        host=config["MYSQL_HOST"], port=3306, database=config["MYSQL_DATABASE"],
        user=config["MYSQL_USER"], password=config["MYSQL_PASSWORD"],
        ssl_verify_cert=True, ssl_verify_identity=True, connection_timeout=10,
    )


ORIGINS = """SELECT r.id, e.codigo, e.nome, r.codigo
             FROM origem r JOIN estabelecimento e ON e.id=r.estabelecimento_id"""


def choose_origin(config, name, identity):
    with closing(open_cloud(config)) as cloud, closing(cloud.cursor()) as cursor:
        cursor.execute(ORIGINS + " JOIN origem_firebird f ON f.origem_id=r.id WHERE f.identidade=%s", (identity,))
        already_linked = cursor.fetchone()
        if already_linked:
            print(f"Vínculo encontrado: {already_linked[2]} ({already_linked[1]} / {already_linked[3]}).")
            return already_linked[1], already_linked[3]
        cursor.execute(ORIGINS + """ LEFT JOIN origem_firebird f ON f.origem_id=r.id
            WHERE f.origem_id IS NULL AND r.codigo='netuno' ORDER BY e.codigo""")
        available = cursor.fetchall()

    matches = [row for row in available if normalize(name) in (normalize(row[1]), normalize(row[2]))]
    if len(matches) == 1:
        destination = matches[0]
    else:
        code = input("Digite o código exibido em Lojas e metas para esta unidade: ").strip().lower()
        destination = next((row for row in available if row[1] == code), None)
    if destination is None:
        raise InstallError("Nenhuma origem Netuno disponível para esse código. Cadastre a loja em Lojas e metas ou confira o vínculo existente.")
    origin_id, code, label, origin = destination
    print(f"Confirme a loja da nuvem: {label} ({code} / {origin}).")
    if input("Digite o código da loja para confirmar: ").strip().lower() != code:
        raise InstallError("Vínculo cancelado.")

    with closing(open_cloud(config)) as cloud, closing(cloud.cursor()) as cursor:
        cursor.execute("INSERT INTO origem_firebird (origem_id, identidade) VALUES (%s,%s)", (origin_id, identity))
        cloud.commit()
    return code, origin


def validate_binding(config, identity):
    with closing(open_cloud(config)) as cloud, closing(cloud.cursor()) as cursor:
        cursor.execute(ORIGINS + """ JOIN origem_firebird f ON f.origem_id=r.id
            WHERE f.identidade=%s AND e.codigo=%s AND r.codigo=%s""",
            (identity, config["ESTABELECIMENTO"], config["ORIGEM"]))
        if cursor.fetchone() is None:
            raise InstallError("O vínculo da loja não está mais ativo. Execute a instalação novamente.")


TASK_SCRIPT = r"""
$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Text.UTF8Encoding]::new()
$d = [Console]::ReadLine() | ConvertFrom-Json
$shell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$args = '-NoProfile -NonInteractive -WindowStyle Hidden -Command "& ''{0}'' --sincronizar ''{1}''; exit $LASTEXITCODE"' -f $d.binary.Replace("'", "''"), $d.code
$action = New-ScheduledTaskAction -Execute $shell -Argument $args
$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(5) -RepetitionInterval (New-TimeSpan -Minutes 5)
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Minutes 15)
$account = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$task = @{TaskName="RankingVendasPro-$($d.code)"; Action=$action; Trigger=$trigger; Settings=$settings; Force=$true}
if ($d.unattended) {
    $credential = Get-Credential -UserName $account -Message 'Informe a senha da conta Windows para executar sem login.'
    if (!$credential -or $credential.UserName -ine $account) { throw 'Confirme a mesma conta Windows usada na instalação.' }
    Register-ScheduledTask @task -User $account -Password ($credential.GetNetworkCredential().Password) | Out-Null
} else {
    $principal = New-ScheduledTaskPrincipal -UserId $account -LogonType Interactive
    Register-ScheduledTask @task -Principal $principal | Out-Null
}
"""


def register_task(binary, code, unattended):
    command = base64.b64encode(TASK_SCRIPT.encode("utf-16le")).decode()
    shell = Path(os.environ["SystemRoot"]) / "System32/WindowsPowerShell/v1.0/powershell.exe"
    result = subprocess.run(
        [str(shell), "-NoProfile", "-EncodedCommand", command],
        input=(json.dumps({"binary": str(binary), "code": code, "unattended": unattended}) + "\n").encode(),
        check=False,
    )
    if result.returncode:
        raise InstallError("A carga foi executada, mas o Agendador do Windows não registrou a tarefa.")


def sync(config, client):
    os.environ.update(config)
    os.environ["FB_CLIENT_LIBRARY"] = str(client)
    if agente.main(["--uma-vez"]):
        raise InstallError("A sincronização falhou. Consulte o log do agente.")


def bundled_client(args):
    if args.cliente_firebird:
        return Path(args.cliente_firebird).resolve(strict=True)
    return DATA / "firebird" / "fbclient.dll"


def install(args, client):
    if not args.dsn and not Path(DATABASE).is_file():
        raise InstallError(f"Arquivo Firebird não encontrado em {DATABASE}. Execute na máquina da loja.")
    config = {
        "FB_DSN": args.dsn or "localhost:" + DATABASE,
        "FB_USER": input("Usuário de leitura do Firebird: ").strip(),
        "FB_PASSWORD": getpass("Senha do Firebird: "),
    }
    name, identity = detect(config, client)
    print(f"Loja detectada no Firebird: {name}")
    if args.detectar:
        return
    config.update({
        "MYSQL_HOST": HOST, "MYSQL_DATABASE": MYSQL_DATABASE,
        "MYSQL_USER": input("Usuário do MySQL: ").strip(),
        "MYSQL_PASSWORD": getpass("Senha do MySQL: "),
    })
    code, origin = choose_origin(config, name, identity)
    if not LOJA_CODE.fullmatch(code):
        raise InstallError("O código da loja na nuvem precisa conter apenas letras minúsculas, números e hífens.")
    config.update({"ESTABELECIMENTO": code, "ORIGEM": origin})
    store_dir = STATE / code
    store_dir.mkdir(parents=True, exist_ok=True)
    configure_log(store_dir)
    sync(config, client)
    saved = {"connection": config, "identity": identity, "client": args.cliente_firebird and str(client)}
    write_atomic(store_dir / "conexao.dat", dpapi(json.dumps(saved).encode()))
    binary = store_dir / "RankingVendasPro-Agente.exe"
    if Path(sys.executable).resolve() != binary.resolve():
        temporary = binary.with_suffix(".tmp")
        shutil.copyfile(sys.executable, temporary)
        temporary.replace(binary)
    register_task(binary, code, args.sem_login)
    print(f"Instalado para {name}. Frequência de cinco minutos. Log: {store_dir / 'agente.log'}")


def write_atomic(path, content):
    temporary = path.with_suffix(".tmp")
    temporary.write_bytes(content)
    temporary.replace(path)


def configure_log(folder):
    handler = RotatingFileHandler(folder / "agente.log", maxBytes=1_000_000, backupCount=3, encoding="utf-8")
    handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(message)s"))
    logging.getLogger().addHandler(handler)


def main():
    if sys.platform != "win32":
        raise InstallError("Este instalador é para Windows.")
    parser = argparse.ArgumentParser(description="Ranking de Vendas Pro | Agente Netuno")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--detectar", action="store_true", help="Identifica a loja sem gravar vendas.")
    mode.add_argument("--sincronizar", metavar="CODIGO", help=argparse.SUPPRESS)
    parser.add_argument("--dsn", help="Endereço Firebird alternativo.")
    parser.add_argument("--cliente-firebird", help="DLL Firebird alternativa.")
    parser.add_argument("--sem-login", action="store_true", help="Agenda a tarefa mesmo sem sessão aberta.")
    args = parser.parse_args()
    if not args.sincronizar:
        if not args.detectar and not getattr(sys, "frozen", False):
            raise InstallError("Execute a instalação pelo arquivo EXE.")
        with os.add_dll_directory(str(bundled_client(args).parent)):
            install(args, bundled_client(args))
        return
    if not LOJA_CODE.fullmatch(args.sincronizar):
        raise InstallError("Código de loja inválido.")
    store_dir = STATE / args.sincronizar
    configure_log(store_dir)
    saved = json.loads(dpapi((store_dir / "conexao.dat").read_bytes(), decrypt=True))
    config = saved["connection"]
    if config["ESTABELECIMENTO"] != args.sincronizar:
        raise InstallError("A configuração pertence a outra loja.")
    client = Path(saved["client"]) if saved["client"] else bundled_client(args)
    with os.add_dll_directory(str(client.parent)):
        _, identity = detect(config, client)
        if identity != saved["identity"]:
            raise InstallError("O Firebird atual pertence a outra loja. Nenhuma venda foi enviada.")
        validate_binding(config, identity)
        sync(config, client)


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    try:
        main()
    except (InstallError, OSError, mysql.connector.Error, EOFError, KeyboardInterrupt) as error:
        logging.error("%s", error if isinstance(error, InstallError) else f"Falha do agente ({type(error).__name__}, código {getattr(error, 'errno', None)}).")
        if getattr(sys, "frozen", False) and len(sys.argv) == 1 and sys.stdin.isatty():
            input("Pressione Enter para fechar.")
        raise SystemExit(1)
    if getattr(sys, "frozen", False) and len(sys.argv) == 1 and sys.stdin.isatty():
        input("Pressione Enter para fechar.")

