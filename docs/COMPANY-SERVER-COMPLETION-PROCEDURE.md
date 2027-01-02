# StockGuardPro Company Server Completion Procedure

This is the repeatable procedure for completing the Windows company-server installation, validating offline operation, enabling LAN access, and confirming cloud synchronization.

## Security rules

- Run administrative commands from **Administrator PowerShell**.
- Never place passwords, JWT secrets, `SYNC_SECRET`, activation tokens, private release keys, or company exports in this document.
- The company server keeps MongoDB local-only. LAN clients access the application on port `8080`; they do not connect directly to MongoDB.
- Use the company server's actual LAN address in the browser. The current test server address is `192.168.1.120`.

## 1. Confirm prerequisites

Run this one-line command:

```powershell
node --version;mongod --version;mongodump --version;Get-Service MongoDB | Select-Object Status,StartType;Get-NetIPAddress -AddressFamily IPv4 | Where-Object {$_.IPAddress -notlike '127.*'} | Select-Object InterfaceAlias,IPAddress
```

Required results:

- Node.js is installed.
- MongoDB is installed and set to `Automatic`.
- MongoDB Database Tools are installed.
- The company server has a private LAN IPv4 address.

If MongoDB is stopped, run:

```powershell
Start-Service MongoDB;Start-Sleep -Seconds 5;mongosh "mongodb://127.0.0.1:27017/stockguardpro_local" --quiet --eval "db.runCommand({ping:1})"
```

Expected MongoDB result: `{ ok: 1 }`.

## 2. Confirm the protected local configuration

Do not print the values. Only confirm that the required names exist:

```powershell
foreach($n in 'CLOUD_API_URL','SYNC_SECRET','LOCAL_COMPANY_ID','LOCAL_SERVER_ID','LOCAL_ACTIVATION_TOKEN','MONGODB_URI_LOCAL','JWT_SECRET','JWT_REFRESH_SECRET','PLATFORM_JWT_SECRET'){[pscustomobject]@{Name=$n;Configured=(Select-String -LiteralPath 'C:\StockGuardPro\config\.env' -Pattern "^$n=" -Quiet)}}
```

Every `Configured` value must be `True`.

## 3. Register automatic startup

Confirm both tasks:

```powershell
Get-ScheduledTask -TaskName "StockGuardPro Local Server","StockGuardPro Update Agent" | Select-Object TaskName,State
```

Start the local server and update agent:

```powershell
Start-Service MongoDB;Start-ScheduledTask -TaskName "StockGuardPro Local Server";Start-ScheduledTask -TaskName "StockGuardPro Update Agent";Start-Sleep -Seconds 12
```

## 4. Confirm local server and frontend

Run:

```powershell
$h=Invoke-RestMethod "http://127.0.0.1:8080/api/health";$p=(Invoke-WebRequest "http://127.0.0.1:8080/" -UseBasicParsing).StatusCode;[pscustomobject]@{Health=$h.status;Database=$h.database.state;Sync=$h.features.sync;FrontendHTTP=$p}
```

Expected values:

```text
Health       OK
Database     connected
Sync         True
FrontendHTTP 200
```

Open the local frontend on the company server at:

```text
http://127.0.0.1:8080/
```

## 5. Confirm the local browser policy

The local response must allow action handlers and the icon stylesheet:

```powershell
(Invoke-WebRequest "http://127.0.0.1:8080/" -UseBasicParsing).Headers["Content-Security-Policy"]
```

The result must contain:

```text
script-src-attr 'unsafe-inline'
style-src 'self' 'unsafe-inline' https://cdnjs.cloudflare.com
```

If the browser still shows old errors, stop the process on port 8080, restart the scheduled task, and hard-refresh:

```powershell
Get-NetTCPConnection -LocalPort 8080 -State Listen -ErrorAction SilentlyContinue|Select-Object -ExpandProperty OwningProcess -Unique|ForEach-Object {Stop-Process -Id $_ -Force};Start-Sleep -Seconds 3;Start-ScheduledTask -TaskName "StockGuardPro Local Server";Start-Sleep -Seconds 12
```

Then press `Ctrl + F5` in the browser. Use `http://`, not `https://`, for the LAN address.

## 6. Enable and test LAN access

From another desktop on the same private network, replace the address if the server has a different IPv4 address:

```powershell
(Test-NetConnection -ComputerName 192.168.1.120 -Port 8080).TcpTestSucceeded;(Invoke-WebRequest "http://192.168.1.120:8080/" -UseBasicParsing).StatusCode
```

Expected result: `True` and `200`.

Open this URL on each LAN desktop:

```text
http://192.168.1.120:8080/
```

Do not use `https://192.168.1.120:8080/`; the local server is HTTP unless a separate TLS reverse proxy has been installed.

## 7. Confirm synchronization

On the company server, check local health and scheduled-task results:

```powershell
$h=Invoke-RestMethod "http://127.0.0.1:8080/api/health";$s=Get-ScheduledTaskInfo -TaskName "StockGuardPro Local Server";$u=Get-ScheduledTaskInfo -TaskName "StockGuardPro Update Agent";[pscustomobject]@{Health=$h.status;Database=$h.database.state;Sync=$h.features.sync;ServerTask=$s.LastTaskResult;UpdateTask=$u.LastTaskResult}
```

Expected values:

- `Health`: `OK`
- `Database`: `connected`
- `Sync`: `True`
- `ServerTask`: `0`
- `UpdateTask`: `0`

Perform one controlled test in each direction:

1. Create a harmless test record online and confirm it appears locally after the sync interval.
2. Create a harmless test record locally and confirm it appears online after the sync interval.
3. Confirm the employee list, subscription plan, branches, inventory, and company settings remain company-scoped.
4. Remove only the test records after verification.

Check recent sync messages:

```powershell
Get-ChildItem "C:\StockGuardPro\current\backend\logs" -File|Sort-Object LastWriteTime -Descending|Select-Object -First 1|ForEach-Object {Get-Content $_.FullName -Tail 100|Select-String "\[Sync\]|error|Error|conflict"}
```

## 8. Confirm Super Admin reporting

In Super Admin, open the local-server/company details page and confirm:

- The company is listed under the correct company ID.
- The local server ID is displayed.
- The last heartbeat/device presence time updates.
- LAN devices are visible with their device name or device ID.
- A blocked device is rejected on its next authenticated request.
- The installed version and update-agent status are visible.

If the local log shows repeated offline skips while the server has internet, test the cloud API without displaying secrets:

```powershell
Set-Location "C:\StockGuardPro\current\backend";node -e "fetch('https://stockguardpro-production.up.railway.app/api/health').then(async r=>console.log('CloudHTTP='+r.status,await r.text())).catch(e=>console.error('CloudError='+e.message))"
```

Expected result: `CloudHTTP=200` and cloud health `OK`.

## 9. Daily operating routine

At the start of the workday:

1. Turn on the company server.
2. Confirm MongoDB is running automatically.
3. Wait for the local-server scheduled task to start.
4. Open the application from a LAN desktop.
5. Confirm the health and sync indicators before entering transactions.

At the end of the workday:

1. Finish or review pending sync conflicts.
2. Confirm the latest backup completed according to the company backup policy.
3. Leave the server powered on if overnight synchronization or updates are required.

The server can continue working offline. New local changes remain in the local database and sync queues until internet access returns. Cloud-only services such as online payment providers, cloud notifications, and remote Super Admin visibility require internet access.

## 10. Recovery checks

If the frontend does not load:

```powershell
Get-Service MongoDB | Select-Object Status;Get-ScheduledTask -TaskName "StockGuardPro Local Server" | Select-Object State;Invoke-RestMethod "http://127.0.0.1:8080/api/health" -TimeoutSec 15
```

If the LAN browser reports `ERR_SSL_PROTOCOL_ERROR`, use the HTTP URL and clear the browser cache. Do not add HTTPS to port 8080 unless a TLS reverse proxy is intentionally configured.

If login reports CORS rejection, inspect the server log:

```powershell
Get-ChildItem "C:\StockGuardPro\current\backend\logs" -File|Sort-Object LastWriteTime -Descending|Select-Object -First 1|ForEach-Object {Get-Content $_.FullName -Tail 100|Select-String "Origin is not allowed|company/login|status.*500"}
```

If sync reports conflicts, do not delete the queue or database. Record the conflict, choose the approved resolution in the application, and retain the local payload until the cloud copy is verified.

## Completion standard

The installation is complete when all of the following are true:

- Local health is `OK`.
- MongoDB is `connected`.
- Local sync is `True`.
- Frontend HTTP status is `200`.
- Both scheduled tasks are registered and successful.
- LAN desktops can open the frontend over `http://SERVER_IP:8080/`.
- Icons and action buttons work after a hard refresh.
- Online-to-local and local-to-online test records synchronize.
- Super Admin shows the local server heartbeat and device presence.
- No secrets or company data are stored in the installation log.
