"""One-time copy of the old SQLite memory (memory.db) into MySQL.

Run once from the ai-service folder, after `php artisan migrate`:
    python migrate_memory_data.py

Ids are kept as they are, because the approved examples in Qdrant and the
learned rules point to episode ids. Running it twice is safe: rows that already
exist are skipped.
"""
import sqlite3
from contextlib import closing
from pathlib import Path

import memory

OLD_DB = Path(__file__).parent / "memory.db"

# table in memory.db -> (table in MySQL, columns to copy)
TABLES = {
    "episodes": (
        "ai_episodes",
        ["id", "company_id", "client_id", "request", "output", "status", "feedback", "created_at"],
    ),
    "messages": (
        "ai_messages",
        ["id", "conversation_id", "company_id", "client_id", "role", "content", "created_at"],
    ),
    "client_profiles": (
        "ai_client_profiles",
        ["company_id", "client_id", "client_name", "industry", "brand_tone", "audience", "platforms", "avoid"],
    ),
    "client_rules": (
        "ai_client_rules",
        ["company_id", "client_id", "rules", "last_episode_id"],
    ),
}


def main() -> None:
    if not OLD_DB.exists():
        print(f"{OLD_DB} not found, nothing to copy.")
        return

    old = sqlite3.connect(OLD_DB)
    old.row_factory = sqlite3.Row

    with closing(memory._connect()) as conn, conn.cursor() as cur:
        for old_table, (new_table, cols) in TABLES.items():
            rows = old.execute(f"SELECT {', '.join(cols)} FROM {old_table}").fetchall()
            sql = (
                f"INSERT IGNORE INTO {new_table} ({', '.join(cols)}) "
                f"VALUES ({', '.join('%s' for _ in cols)})"
            )
            copied = 0
            for row in rows:
                copied += cur.execute(sql, tuple(row[c] for c in cols))
            print(f"{old_table}: {len(rows)} found, {copied} copied")
        conn.commit()

    old.close()
    print("Done.")


if __name__ == "__main__":
    main()