# Windows setup · MySQL 8

Run these commands beside compose.yaml.

## 1. Select the JDK

On the Windows machine used for the audit, this selects the installed JDK 21. For a terminal already configured with JDK 17, the version check alone is enough.

```powershell
$env:JAVA_HOME = "$env:USERPROFILE\.jdks\jbr-21.0.11"
$env:Path = "$env:JAVA_HOME\bin;$env:Path"
mvn --version
```

Check that Maven reports Java 17 or 21. The Maven build targets release 17 on both.

## 2. Set up MySQL using one option

### Option A · Existing Compose file and MySQL 8.4

Start Docker Desktop with Linux containers. The original Compose file exposes the application port only. The supplied `compose.host.yaml` also publishes a MySQL port on loopback so Maven on Windows can connect. Two project names give runtime and tests separate fresh volumes. Only the database service starts.

Run these lines together in the same PowerShell session. Choose and retain the password when prompted. Reuse it when reopening an existing volume.

```powershell
$secret = Read-Host 'Password for these two new local MySQL instances' -AsSecureString
$env:WHITEBOARD_DB_PASSWORD = [Net.NetworkCredential]::new('', $secret).Password

$env:MYSQL_DATABASE_NAME = 'whiteboard'
$env:MYSQL_HOST_PORT = '3307'
docker compose -p whiteboard-stage1 -f compose.yaml -f compose.host.yaml up -d --wait mysql

$env:MYSQL_DATABASE_NAME = 'whiteboard_test'
$env:MYSQL_HOST_PORT = '3308'
docker compose -p whiteboard-stage1-test -f compose.yaml -f compose.host.yaml up -d --wait mysql

$env:DB_URL = 'jdbc:mysql://127.0.0.1:3307/whiteboard?connectionTimeZone=UTC'
$env:DB_USER = 'whiteboard'
$env:DB_PASSWORD = $env:WHITEBOARD_DB_PASSWORD
$env:TEST_DB_HOST = '127.0.0.1'
$env:TEST_DB_PORT = '3308'
$env:TEST_DB_USER = 'whiteboard_test'
$env:TEST_DB_PASSWORD = $env:WHITEBOARD_DB_PASSWORD
```

Continue with the build commands in README.md. To stop the two containers after testing while keeping their volumes, run these in that terminal:

```powershell
docker compose -p whiteboard-stage1-test -f compose.yaml -f compose.host.yaml stop mysql
docker compose -p whiteboard-stage1 -f compose.yaml -f compose.host.yaml stop mysql
```

### Option B · Local MySQL 8 on port 3306

Start your local MySQL service. Open the MySQL client as an administrator. The following path matches the installed Windows MySQL 8.0 client on this machine.

```powershell
& 'C:\Program Files\MySQL\MySQL Server 8.0\bin\mysql.exe' -h 127.0.0.1 -P 3306 -u root -p
```

For a fresh setup, run the following SQL once. MySQL 8.0.18 and later support generating the passwords. Record the password returned for each account. Existing schemas or users with these names should be checked before reusing them. [MySQL password generation](https://dev.mysql.com/doc/refman/8.0/en/password-management.html)

```sql
CREATE DATABASE whiteboard CHARACTER SET utf8mb4;
CREATE DATABASE whiteboard_test CHARACTER SET utf8mb4;
CREATE USER 'whiteboard'@'127.0.0.1' IDENTIFIED BY RANDOM PASSWORD;
CREATE USER 'whiteboard_test'@'127.0.0.1' IDENTIFIED BY RANDOM PASSWORD;
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, REFERENCES ON whiteboard.* TO 'whiteboard'@'127.0.0.1';
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, REFERENCES ON whiteboard_test.* TO 'whiteboard_test'@'127.0.0.1';
exit
```

Back in PowerShell, enter each account's password when prompted:

```powershell
$env:DB_URL = 'jdbc:mysql://127.0.0.1:3306/whiteboard?connectionTimeZone=UTC'
$env:DB_USER = 'whiteboard'
$env:DB_PASSWORD = [Net.NetworkCredential]::new('', (Read-Host 'Runtime account password' -AsSecureString)).Password
$env:TEST_DB_HOST = '127.0.0.1'
$env:TEST_DB_PORT = '3306'
$env:TEST_DB_USER = 'whiteboard_test'
$env:TEST_DB_PASSWORD = [Net.NetworkCredential]::new('', (Read-Host 'Test account password' -AsSecureString)).Password
```

