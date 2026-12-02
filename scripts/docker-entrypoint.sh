#!/bin/sh
set -eu

if [ "$(id -u)" -eq 0 ]; then
  as_node() {
    setpriv --reuid=node --regid=node --init-groups "$@"
  }

  if ! as_node test -w /app/data || ! as_node test -x /app/data; then
    chown -h node:node /app/data
    as_node chmod u+rwx /app/data
  fi

  # Restored databases may have a different owner from the mount itself.
  for file in /app/data/ypage.db /app/data/ypage.db-wal /app/data/ypage.db-shm /app/data/ypage.db-journal; do
    [ -f "$file" ] && [ ! -L "$file" ] || continue
    if ! as_node test -r "$file" || ! as_node test -w "$file"; then
      [ "$(stat -c %h "$file")" -eq 1 ] || continue
      chown -h node:node "$file"
      as_node chmod u+rw "$file"
    fi
  done

  exec setpriv --reuid=node --regid=node --init-groups docker-entrypoint.sh "$@"
fi

exec docker-entrypoint.sh "$@"
