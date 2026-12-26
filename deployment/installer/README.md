# Windows installation layout

Production installations keep replaceable application versions under `versions\` and the active application under `current\`. Keep `.env` under `config\`, MongoDB data in MongoDB's own data directory, and logs/uploads/backups outside `current`. The update agent swaps only `current` and preserves the protected configuration and data directories.
# Production installation

The production bundle is intentionally separate from the development repository. Run these scripts from an elevated PowerShell window on the company server.

1. Extract the release ZIP to a temporary folder. Do not extract it over an existing installation.
2. Install the files: `.installer\Install-Production.ps1 -Bundle C:\Temp\StockGuardPro-vX.Y.Z -InstallRoot C:\StockGuardPro`.
3. Copy the release public key to `C:\StockGuardPro\updater\stockguardpro-release-public.pem`.
4. After the platform activation request is approved, create configuration without overwriting anything: `.installer\New-CompanyEnv.ps1 -InstallRoot C:\StockGuardPro -CompanyId <company-id> -BranchId <branch-id> -MongoUri <local-mongodb-uri> -SyncSecret <32+-character-secret> -ActivationToken <one-time-token> -CloudApiUrl https://your-cloud-api.example.com/api`.
5. Preview scheduled tasks: `.installer\Register-ProductionTasks.ps1 -InstallRoot C:\StockGuardPro -PublicKeyPath C:\StockGuardPro\updater\stockguardpro-release-public.pem`.
6. Review the preview, then register them: add `-Apply` to the same command. The local server starts at boot; the update agent checks every 15 minutes and installs only releases explicitly assigned to this company.
7. Verify `http://127.0.0.1:8080/api/health`, then test a LAN client before enabling production use.

The installer refuses an existing destination and the environment generator refuses an existing `.env`; this protects company data and configuration from accidental overwrite.
