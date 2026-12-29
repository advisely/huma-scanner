# Pi 5 — HUMA data accumulator

This directory contains everything you need to turn a Raspberry Pi 5 into a 24/7 corpus accumulator for HUMA. The Pi runs nightly ingest jobs, holds a Postgres of accumulated labels, and exports refreshed `data/sybil-corpus.csv` + `data/exchanges.csv` for the scanner repo.

This README covers the setup. The merge step (step 3 of the smoke test) and the source weights it applies are not part of the public repository, so a copy built from the public repository alone can ingest and store labels but cannot export a merged corpus.

---

## Hardware assumptions

- Raspberry Pi 5 (4GB minimum, 8GB recommended)
- 1TB SSD over USB-C 3 (Samsung T7 or equivalent)
- Wired ethernet preferred; WiFi works but adds occasional ingest failures
- Powered USB hub if running multiple peripherals (the Pi's 5W draw doesn't leave much budget for spinning SSDs)

Total cost if buying new (mid-2026): ~$140 + ~$80 SSD + ~$20 PSU = ~$240. If you already own the parts: $0.

---

## One-time setup (30 minutes)

### 1. Base OS

Use **Raspberry Pi OS Lite 64-bit (Bookworm or later)**. No desktop environment — this box has one job.

Flash with `rpi-imager`. During flash, pre-configure:
- Hostname: `huma-pi`
- Enable SSH (password OR pubkey)
- Create user `huma` (NOT pi)
- Set timezone, locale

Boot, SSH in:

```bash
ssh huma@huma-pi.local
sudo apt update && sudo apt upgrade -y
```

### 2. Install dependencies

```bash
# Node 22, 22.23.2 or later (from NodeSource — Debian's default node is too old)
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs git postgresql postgresql-contrib age

# pnpm globally
sudo npm install -g pnpm@11.22.0

# Verify
node --version    # v22.23.2 or later
pnpm --version    # 11.22.0
psql --version    # 15+
```

### 3. Postgres setup

```bash
# Start + enable
sudo systemctl enable --now postgresql

# Create user + database
sudo -u postgres createuser --pwprompt huma     # set a password — store it in ~/.huma/.pgpass
sudo -u postgres createdb -O huma huma_corpus

# Test connection
PGPASSWORD=<pw> psql -h localhost -U huma -d huma_corpus -c "SELECT version();"

# Apply schema
PGPASSWORD=<pw> psql -h localhost -U huma -d huma_corpus -f /opt/huma-pi/schema.sql
```

Postgres listens on localhost only by default — leave it that way.

### 4. Clone repos + install scanner deps

```bash
# Pi-side scripts
sudo mkdir -p /opt/huma-pi
sudo chown huma:huma /opt/huma-pi
cd /opt/huma-pi
# Copy pi/ directory contents here (or git clone the project and symlink)

# Scanner repo — needed for the ingest scripts in scanner/tools/
# The scanner is in the scanner/ folder of the repository. The scripts expect it at /opt/huma-scanner.
sudo mkdir -p /opt/huma-scanner-repo
sudo chown huma:huma /opt/huma-scanner-repo
git clone https://github.com/advisely/huma-scanner.git /opt/huma-scanner-repo
sudo ln -s /opt/huma-scanner-repo/scanner /opt/huma-scanner
cd /opt/huma-scanner
pnpm install
```

### 5. Secrets (store in `~/.huma/`)

```bash
mkdir -p ~/.huma
chmod 700 ~/.huma

# Postgres password (used by ingest scripts)
cat > ~/.huma/.pgpass <<EOF
localhost:5432:huma_corpus:huma:<your-pw-here>
EOF
chmod 600 ~/.huma/.pgpass

# GitHub PAT (public_repo scope, read-only) — lifts API rate limit from 60/hr to 5,000/hr
echo "ghp_xxxxxxxxxxxxxxxx" > ~/.huma/github_token
chmod 600 ~/.huma/github_token

# age key for encrypted backups (one-time)
age-keygen -o ~/.huma/backup_key.age
chmod 600 ~/.huma/backup_key.age
# Note the public key it printed — you'll need it for the backup script
```

### 6. Storage paths

The default scripts assume:

| Path | Purpose |
|---|---|
| `/opt/huma-pi/` | Pi-side scripts, schema, cron config (this dir) |
| `/opt/huma-scanner/` | scanner repo clone — source of `tools/ingest-*.ts` |
| `/var/lib/huma/staging/` | per-source CSV staging area before Postgres upsert |
| `/var/lib/huma/backups/` | nightly `pg_dump` outputs (encrypted) |
| `~/.huma/` | secrets (PG password, GitHub token, age key) |

Create the var dirs:

```bash
sudo mkdir -p /var/lib/huma/{staging,backups}
sudo chown -R huma:huma /var/lib/huma
```

### 7. Cron setup

```bash
# Install crontab from the example
crontab /opt/huma-pi/crontab.example

# Verify
crontab -l
```

Tail the cron log to verify first runs:

```bash
tail -f /var/lib/huma/cron.log
```

---

## Sanity checks

After setup, run each step manually once to catch config errors:

```bash
# 1. Postgres reachable
PGPASSFILE=~/.huma/.pgpass psql -h localhost -U huma -d huma_corpus -c "\dt"
# → should list: sybil_labels, exchange_labels, contracts_classified, farm_operators, ingest_runs

# 2. One ingest works
cd /opt/huma-scanner
pnpm tsx tools/ingest-layerzero.ts --limit=100

# 3. Merge produces output (private repository only)
pnpm merge-corpus
ls -la data/sybil-corpus.csv data/exchanges.csv

# 4. Orchestrator runs end-to-end
/opt/huma-pi/scripts/run-nightly.sh
tail -50 /var/lib/huma/cron.log
```

---

## What runs nightly (default crontab)

```
02:00  ingest LayerZero refresh
02:15  ingest Hop GitHub issues
03:00  ingest eth-labels (CEX/DEX/bridge wallets) — weekly (Sundays)
04:00  merge + export CSVs
04:30  pg_dump → encrypted backup
05:00  git commit + push refreshed data/
```

Adjust frequencies in `crontab.example` to match your tolerance for stale data. Daily is enough.

---

## Monitoring

```bash
# Last run of each source
PGPASSFILE=~/.huma/.pgpass psql -h localhost -U huma -d huma_corpus \
  -c "SELECT source, MAX(finished_at) AS last_run, SUM(rows_added) AS total_added FROM ingest_runs GROUP BY source ORDER BY last_run DESC;"

# Corpus size by source
PGPASSFILE=~/.huma/.pgpass psql -h localhost -U huma -d huma_corpus \
  -c "SELECT source, COUNT(*) FROM sybil_labels GROUP BY source ORDER BY COUNT(*) DESC;"

# Disk usage
df -h /var/lib/huma
du -sh /var/lib/huma/* | sort -h
```

Hook these into a daily email or a Healthchecks.io ping if you want active monitoring. For solo-pre-launch, log-and-check-Sunday is fine.

---

## Recovery

If the Pi SD card dies (it will, eventually — even with the OS on the SSD, the boot config lives on SD on many setups):

1. Re-flash a fresh card with steps 1-2
2. Restore Postgres from the most recent encrypted backup:
   ```bash
   age -d -i ~/.huma/backup_key.age /var/lib/huma/backups/huma_corpus-2026-05-17.sql.age \
     | PGPASSFILE=~/.huma/.pgpass psql -h localhost -U huma -d huma_corpus
   ```
3. Re-clone repos + re-install crontab
4. Run one nightly cycle manually to verify

The pre-encrypted backup is what saves you from total loss. Keep one copy on a separate USB drive in a different room. The off-site copy doesn't have to be cloud — `cp` to a phone over USB monthly is fine.
