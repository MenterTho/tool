# Deployment

## Vercel web application

Deploy the repository as a Next.js project. Add only these environment variables in Vercel:

```text
MONGODB_URI
MONGODB_DB_NAME
SYNC_SECRET
```

Do not add Chrome automation variables to Vercel. The web application uses Vercel for the UI and API routes; the Admin Center browser bot must run on a Windows machine with Chrome and its persistent profile.

## Windows sync worker

On the Windows machine that owns the Admin Center session:

```powershell
npm ci
npm run bot:sync
```

For continuous three-hour synchronization:

```powershell
npm run bot:watch
```

The worker needs the bot variables from `.env.local`, including `BOT_PROFILE_DIR`, `BOT_DOWNLOAD_DIR`, `BOT_BROWSER_PATH`, `BOT_HEADLESS`, `TARGET_REGIONS`, and the download timeout settings.

Never commit `.env.local`, `bot-profile`, or downloaded export files.
