"""Structured memory of the AI service, stored in the platform's MySQL database.

Tables (created by the Laravel migration create_ai_memory_tables):
ai_episodes, ai_messages, ai_client_profiles, ai_client_rules.

Every query is filtered by company_id (and client_id where it applies), so one
agency can never read or change another agency's data. The function names and
signatures are the only thing the rest of the service depends on.
"""
import os
from contextlib import closing

import pymysql
from dotenv import load_dotenv
from pymysql.constants import CLIENT
from pymysql.cursors import DictCursor

load_dotenv()


def _connect() -> pymysql.connections.Connection:
    # FOUND_ROWS makes UPDATE report rows that matched, not only rows that changed,
    # so saving the same review twice is not mistaken for a missing episode.
    return pymysql.connect(
        host=os.getenv("DB_HOST", "127.0.0.1"),
        port=int(os.getenv("DB_PORT", "3306")),
        user=os.getenv("DB_USERNAME", "root"),
        password=os.getenv("DB_PASSWORD", ""),
        database=os.getenv("DB_DATABASE", "admind"),
        charset="utf8mb4",
        cursorclass=DictCursor,
        client_flag=CLIENT.FOUND_ROWS,
        autocommit=False,
    )


# ----------------------------------------------------------------- episodes


def save_episode(company_id: int, client_id: int, request: str, output: str) -> int:
    with closing(_connect()) as conn, conn.cursor() as cur:
        cur.execute(
            "INSERT INTO ai_episodes (company_id, client_id, request, output) "
            "VALUES (%s, %s, %s, %s)",
            (company_id, client_id, request, output),
        )
        conn.commit()
        return cur.lastrowid


def add_feedback(episode_id: int, company_id: int, status: str, feedback: str) -> bool:
    """Update an episode. company_id must match, so one tenant can't touch another's."""
    with closing(_connect()) as conn, conn.cursor() as cur:
        cur.execute(
            "UPDATE ai_episodes SET status = %s, feedback = %s "
            "WHERE id = %s AND company_id = %s",
            (status, feedback, episode_id, company_id),
        )
        conn.commit()
        return cur.rowcount > 0


def get_recent_feedback(company_id: int, client_id: int, limit: int = 5) -> str:
    """Return the last reviewed episodes for this client as plain text."""
    with closing(_connect()) as conn, conn.cursor() as cur:
        cur.execute(
            "SELECT request, status, feedback FROM ai_episodes "
            "WHERE company_id = %s AND client_id = %s AND status != 'pending' "
            "ORDER BY id DESC LIMIT %s",
            (company_id, client_id, limit),
        )
        rows = cur.fetchall()
    return "\n".join(
        f"- [{r['status']}] Request: {r['request']} | Feedback: {r['feedback'] or 'none'}"
        for r in rows
    )


def get_episode(episode_id: int, company_id: int) -> dict | None:
    """One episode (request + output), only if it belongs to this company."""
    with closing(_connect()) as conn, conn.cursor() as cur:
        cur.execute(
            "SELECT client_id, request, output FROM ai_episodes "
            "WHERE id = %s AND company_id = %s",
            (episode_id, company_id),
        )
        row = cur.fetchone()
    return dict(row) if row else None


# ----------------------------------------------------------------- messages


def add_message(
    conversation_id: str, company_id: int, client_id: int, role: str, content: str
) -> None:
    with closing(_connect()) as conn, conn.cursor() as cur:
        cur.execute(
            "INSERT INTO ai_messages (conversation_id, company_id, client_id, role, content) "
            "VALUES (%s, %s, %s, %s, %s)",
            (conversation_id, company_id, client_id, role, content),
        )
        conn.commit()


def get_conversation(conversation_id: str, company_id: int, limit: int = 10) -> str:
    """Last `limit` messages of this conversation as plain text (oldest first)."""
    with closing(_connect()) as conn, conn.cursor() as cur:
        cur.execute(
            "SELECT role, content FROM ai_messages "
            "WHERE conversation_id = %s AND company_id = %s "
            "ORDER BY id DESC LIMIT %s",
            (conversation_id, company_id, limit),
        )
        rows = list(cur.fetchall())
    rows.reverse()
    return "\n".join(f"{r['role']}: {r['content'][:800]}" for r in rows)


# ----------------------------------------------------------------- profiles

PROFILE_LABELS = {
    "client_name": "Client name",
    "industry": "Industry",
    "brand_tone": "Brand tone",
    "audience": "Target audience",
    "platforms": "Platforms",
    "avoid": "Never use / avoid",
}


def save_profile(company_id: int, client_id: int, **fields: str) -> None:
    """Create or fully replace the profile of one client."""
    cols = list(PROFILE_LABELS)
    values = [fields.get(c, "") for c in cols]
    with closing(_connect()) as conn, conn.cursor() as cur:
        cur.execute(
            f"INSERT INTO ai_client_profiles (company_id, client_id, {', '.join(cols)}) "
            f"VALUES (%s, %s, {', '.join('%s' for _ in cols)}) "
            f"ON DUPLICATE KEY UPDATE "
            f"{', '.join(f'{c} = VALUES({c})' for c in cols)}",
            (company_id, client_id, *values),
        )
        conn.commit()


def get_profile(company_id: int, client_id: int) -> str:
    """Client profile as plain text, or '' if none exists."""
    with closing(_connect()) as conn, conn.cursor() as cur:
        cur.execute(
            "SELECT * FROM ai_client_profiles WHERE company_id = %s AND client_id = %s",
            (company_id, client_id),
        )
        row = cur.fetchone()
    if not row:
        return ""
    return "\n".join(
        f"- {label}: {row[col]}" for col, label in PROFILE_LABELS.items() if row[col]
    )


# -------------------------------------------------------------------- rules


def get_rules(company_id: int, client_id: int) -> tuple[str, int]:
    """Learned style rules for a client, and the last episode they were built from."""
    with closing(_connect()) as conn, conn.cursor() as cur:
        cur.execute(
            "SELECT rules, last_episode_id FROM ai_client_rules "
            "WHERE company_id = %s AND client_id = %s",
            (company_id, client_id),
        )
        row = cur.fetchone()
    return (row["rules"], row["last_episode_id"]) if row else ("", 0)


def save_rules(company_id: int, client_id: int, rules: str, last_episode_id: int) -> None:
    with closing(_connect()) as conn, conn.cursor() as cur:
        cur.execute(
            "INSERT INTO ai_client_rules (company_id, client_id, rules, last_episode_id) "
            "VALUES (%s, %s, %s, %s) "
            "ON DUPLICATE KEY UPDATE "
            "rules = VALUES(rules), last_episode_id = VALUES(last_episode_id)",
            (company_id, client_id, rules, last_episode_id),
        )
        conn.commit()


def get_unconsolidated_feedback(company_id: int, client_id: int) -> list[dict]:
    """Rejected episodes with a written comment, not yet merged into the rules."""
    _, last_id = get_rules(company_id, client_id)
    with closing(_connect()) as conn, conn.cursor() as cur:
        cur.execute(
            "SELECT id, feedback FROM ai_episodes "
            "WHERE company_id = %s AND client_id = %s AND status = 'rejected' "
            "AND feedback IS NOT NULL AND feedback != '' AND id > %s ORDER BY id",
            (company_id, client_id, last_id),
        )
        rows = cur.fetchall()
    return [dict(r) for r in rows]


# ------------------------------------------------------------------ cleanup


def prune(
    company_id: int, client_id: int, max_episodes: int, message_days: int
) -> dict:
    """Delete old episodes and old chat messages for one client.

    Keeps the newest `max_episodes` episodes. Rejected episodes whose comment has
    not yet been merged into the learned rules are never deleted, so nothing is
    lost before it was learned.
    """
    _, last_id = get_rules(company_id, client_id)
    with closing(_connect()) as conn, conn.cursor() as cur:
        # Id of the oldest episode we keep. MySQL cannot select from the table it
        # deletes from inside a subquery, so the cut-off is looked up first.
        if max_episodes > 0:
            cur.execute(
                "SELECT id FROM ai_episodes WHERE company_id = %s AND client_id = %s "
                "ORDER BY id DESC LIMIT 1 OFFSET %s",
                (company_id, client_id, max_episodes - 1),
            )
            row = cur.fetchone()
            cutoff = row["id"] if row else 0  # fewer episodes than the limit
        else:
            cutoff = 2**63 - 1
        eps = 0
        if cutoff:
            eps = cur.execute(
                "DELETE FROM ai_episodes WHERE company_id = %s AND client_id = %s "
                "AND id < %s "
                "AND NOT (status = 'rejected' AND feedback IS NOT NULL "
                "AND feedback != '' AND id > %s)",
                (company_id, client_id, cutoff, last_id),
            )
        msgs = cur.execute(
            "DELETE FROM ai_messages WHERE company_id = %s AND client_id = %s "
            "AND created_at < (NOW() - INTERVAL %s DAY)",
            (company_id, client_id, int(message_days)),
        )
        conn.commit()
    return {"episodes": eps, "messages": msgs}


_TABLES = {
    "episodes": "ai_episodes",
    "messages": "ai_messages",
    "client_profiles": "ai_client_profiles",
    "client_rules": "ai_client_rules",
}


def delete_client(company_id: int, client_id: int) -> dict:
    """Delete everything this store knows about one client."""
    counts = {}
    with closing(_connect()) as conn, conn.cursor() as cur:
        for key, table in _TABLES.items():
            counts[key] = cur.execute(
                f"DELETE FROM {table} WHERE company_id = %s AND client_id = %s",
                (company_id, client_id),
            )
        conn.commit()
    return counts