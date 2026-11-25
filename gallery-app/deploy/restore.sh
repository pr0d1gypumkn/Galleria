#!/usr/bin/env bash
# Restore Galleria from a backup made by backup.sh.
#   sudo /opt/galleria/current/deploy/restore.sh                  # list backups
#   sudo /opt/galleria/current/deploy/restore.sh 20261125-033012  # restore that one
#
# The current data is moved aside (not deleted) to DATA_DIR.before-restore-<timestamp>.
set -euo pipefail

DATA_DIR=${DATA_DIR:-/var/lib/galleria}
BACKUP_DIR=${BACKUP_DIR:-/var/backups/galleria}
APP_USER=${APP_USER:-galleria}

[[ $EUID -eq 0 ]] || { echo "Run as root: sudo $0 $*" >&2; exit 1; }

if [[ $# -eq 0 ]]; then
  echo "Available backups in $BACKUP_DIR:"
  find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -type d -name '2*' ! -name '*.partial' -printf '  %f\n' | sort
  echo "Usage: sudo $0 <backup-name>"
  exit 0
fi

if [[ -d $1 ]]; then src=${1%/}; else src="$BACKUP_DIR/${1%/}"; fi # a name or a full path
[[ -f $src/galleria.db && -d $src/uploads ]] || { echo "Not a valid backup: $src" >&2; exit 1; }

read -rp "Replace the live data in $DATA_DIR with backup $(basename "$src")? Type 'restore' to continue: " answer
[[ $answer == restore ]] || { echo "Cancelled."; exit 1; }

aside="$DATA_DIR.before-restore-$(date +%Y%m%d-%H%M%S)"
echo "Stopping Galleria"
systemctl stop galleria

mv "$DATA_DIR" "$aside"
install -d -m 0750 -o "$APP_USER" -g "$APP_USER" "$DATA_DIR"
cp "$src/galleria.db" "$DATA_DIR/galleria.db"
rsync -a "$src/uploads/" "$DATA_DIR/uploads/"
chown -R "$APP_USER:$APP_USER" "$DATA_DIR"

echo "Starting Galleria"
systemctl start galleria
echo "Restored $(basename "$src"). Previous data kept at $aside (delete it once you're happy)."
echo "Note: anyone who signed in after this backup was taken will need to sign in again."
