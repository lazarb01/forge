# FORGE
Private, local-first personal discipline log. No accounts, analytics, CDN or backend.

## Local test (Mac)
Unzip FORGE.zip, then `cd ~/Downloads/forge && python3 -m http.server 8003`. Open http://localhost:8003. Create a passphrase and choose your start date. Settings (gear) sets weekly drinking/spending and training targets. Use dummy entries for testing.

## GitHub Pages
Create a public repository named forge containing these files only. Enable Settings → Pages → Deploy from a branch → main / root. Open the published HTTPS URL in Safari and use Share → Add to Home Screen. Create your private log there. Localhost and the published site have separate storage. No Supabase required.

## Privacy and backup
Records are encrypted with AES-GCM and a key derived from the passphrase using PBKDF2-SHA256 (600,000 iterations, random salt). Ciphertext is stored in localStorage; the key and unlocked records exist in memory. Lock manually or close/reload the app. This is not an audited security product: a compromised device, malicious site update, or someone using the unlocked app can access records. Use a strong unique passphrase and device lock. No automatic synchronization or password recovery. Browser storage may be cleared or evicted. Settings → Backup creates an encrypted .forge file; keep it somewhere safe. Restore requires its original passphrase. Never commit backups to GitHub. No migration from ClearDays is provided.

## Features
Alcohol-free timer, estimated weekly-habit savings/drinks avoided, streak history, gym/BJJ/run sessions, weekly targets, monthly/yearly calendar, searchable journal, five optional daily ratings, trend charts and training/rest mood comparison. Exercise details and techniques are free-text, not a structured exercise database. Calendar alcohol-free status is inferred from recorded streaks. No automatic health or workout sensor integration.
