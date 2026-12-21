# Disciplina (repo: forge)

Private, local-first discipline log: alcohol-free and/or smoke-free timers with a sourced body timeline, training (your own activities: pick from suggestions or add any), exam preparation, daily check-ins, history and insights.
No accounts, no backend, no analytics, no external scripts.

## Run locally (Mac)
    pkill -f 'python.*-m http.server'; cd ~/Downloads/forge && python3 -m http.server 8000
Open http://localhost:8000. Localhost and the published site have separate storage.

## Publish
    cd ~/Downloads/forge && git add . && git commit -m "Update Disciplina" && git push
GitHub Pages: https://lazarb01.github.io/forge/

## Language
Settings → Language switches the whole app between English and Serbian (Latin). The choice is stored unencrypted under `forge-v1-lang`; it is not personal data.

## Data and security
- Records live in localStorage under the key `forge-v1` as `{salt, iv, data}` (base64).
- Encryption: AES-GCM-256 with a fresh 12-byte IV per save; key from the passphrase via PBKDF2-SHA256, 600,000 iterations, 16-byte random salt. The key is non-extractable and only in memory.
- Lock removes the key from memory. The app auto-locks after 5 minutes in the background. While unlocked, anyone holding the phone can read it.
- Schema 4 (v2.6) adds `activities` (your list; sessions keep the activity id in `type`, the original ids `Gym`, `BJJ`, `Run` are unchanged), `modules.study` and `currency`. Records from earlier versions get the three original activities, so nothing changes for them. Removing an activity only hides it; its sessions stay.
- Schema 3 (v2.4) adds `tracks`, `smoking` and `exams`; alcohol keeps its original v1 fields (`start`, `previous`, `drinking`).
- Records carry `schemaVersion`. `migrate()` in app.js upgrades older records on unlock; it is idempotent and never deletes records. Before the first migration and before any restore, an encrypted copy of the previous records is kept under `forge-v1-safety-*`.
- Backup (Settings → Create backup) is an exact copy of the encrypted record (`.forge`). It opens only with the passphrase that was active when it was made. Backups from every earlier version restore.
- Never commit `.forge` files or any personal data.

## Releasing a new version
Bump `APP_VERSION` in app.js, `VERSION` in sw.js and the `?v=` query strings in index.html together.
The service worker is network-first, keeps an offline copy and only deletes `forge-shell-*` caches. It never touches records.

## Not tested
No independent security audit. Tested in desktop Chrome with an iPhone-sized viewport, not on a physical iPhone with Safari.

## Health timeline sources
WHO (smoking cessation Q&A), NHS, NHS inform, US National Cancer Institute, Cleveland Clinic, British Liver Trust, Mehta et al. BMJ Open 2018, Roerecke et al. Lancet Public Health 2017, van Eijk et al. Alcohol Clin Exp Res 2013, Forey et al. Biomarker Research 2013, Gepner et al. American Heart Journal 2011, IARC Handbooks Vol. 20A, Harvard Health, Carlat Report. Population-level findings; not medical advice.
