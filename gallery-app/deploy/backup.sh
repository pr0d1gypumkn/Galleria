#!/usr/bin/env bash
# Snapshot the Galleria database and photos. Run daily by galleria-backup.timer; safe to run by hand:
#   sudo systemctl start galleria-backup     (or)     sudo /opt/galleria/current/deploy/backup.sh
#
# Each backup is a folder BACKUP_DIR/<timestamp>/ containing:
#   galleria.db   consistent SQLite snapshot (taken with the online backup API, safe while running)
#   uploads/      photo files, hard-linked to the previous backup so unchanged photos take no extra space
#
# These live on the same disk as the app. Copy BACKUP_DIR somewhere else too (rclone, restic, a
# provider snapshot...), or a lost disk takes the backups with it.
set -euo pipefail

DATA_DIR=${DATA_DIR:-/var/lib/galleria}
BACKUP_DIR=${BACKUP_DIR:-/var/backups/galleria}
KEEP_DAYS=${KEEP_DAYS:-14}

[[ -f $DATA_DIR/galleria.db ]] || { echo "No database at $DATA_DIR/galleria.db" >&2; exit 1; }
umask 077
mkdir -p "$BACKUP_DIR"

stamp=$(date +%Y%m%d-%H%M%S)
dest="$BACKUP_DIR/$stamp"
partial="$dest.partial"
rm -rf "$partial"
mkdir -p "$partial"

previous=$(find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -type d -name '2*' ! -name '*.partial' -printf '%f\n' | sort | tail -1)

sqlite3 "$DATA_DIR/galleria.db" ".backup '$partial/galleria.db'"
sqlite3 "$partial/galleria.db" 'PRAGMA integrity_check;' | grep -qx ok || { echo "Backup integrity check failed" >&2; exit 1; }

link_dest=()
[[ -n $previous && -d $BACKUP_DIR/$previous/uploads ]] && link_dest=(--link-dest="$BACKUP_DIR/$previous/uploads")
rsync -a "${link_dest[@]}" "$DATA_DIR/uploads/" "$partial/uploads/"

mv "$partial" "$dest"
echo "Backup written to $dest ($(du -sh "$dest" | cut -f1) on disk, photos shared with earlier backups)"

# Retention: drop backups older than KEEP_DAYS, but always keep the newest 3.
find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -type d -name '2*' ! -name '*.partial' -printf '%f\n' | sort -r |
  tail -n +4 | while read -r old; do
  if [[ -n $(find "$BACKUP_DIR/$old" -maxdepth 0 -mtime +"$KEEP_DAYS") ]]; then
    rm -rf "${BACKUP_DIR:?}/$old"
    echo "Removed old backup $old"
  fi
done
