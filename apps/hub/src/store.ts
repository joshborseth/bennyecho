import { Database } from "bun:sqlite";
import { chmodSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import type { Gate, Ticket } from "./gate.ts";

export interface Memory {
  readonly id: number;
  readonly text: string;
  readonly createdAt: string;
}

export interface SavedTimer {
  readonly id: string;
  readonly device: string;
  readonly label: string | null;
  readonly startedAt: number;
  /** While paused: how much is left, in milliseconds. `endsAt` then is where it stood. */
  readonly pausedLeft: number | null;
  readonly endsAt: number;
}

/** What Benny keeps between restarts, in one SQLite file only this user can read. */
export class Store {
  private readonly db: Database;

  constructor(
    dataDir: string | null,
    private readonly gate: Gate,
  ) {
    if (dataDir === null) this.db = new Database(":memory:", { strict: true });
    else {
      mkdirSync(dataDir, { recursive: true, mode: 0o700 });
      const path = join(dataDir, "benny.sqlite");
      this.db = new Database(path, { create: true, strict: true });
      chmodSync(path, 0o600);
      this.db.run("PRAGMA journal_mode = WAL");
    }
    this.db.run("CREATE TABLE IF NOT EXISTS memories (id INTEGER PRIMARY KEY AUTOINCREMENT, text TEXT NOT NULL, created_at TEXT NOT NULL)");
    this.db.run("CREATE TABLE IF NOT EXISTS timers (id TEXT PRIMARY KEY, device TEXT NOT NULL, label TEXT, started_at INTEGER NOT NULL, ends_at INTEGER NOT NULL, paused_left INTEGER)");
    // Files from before timers could pause.
    const columns = this.db.query<{ name: string }, []>("SELECT name FROM pragma_table_info('timers')").all().map((column) => column.name);
    if (!columns.includes("paused_left")) this.db.run("ALTER TABLE timers ADD COLUMN paused_left INTEGER");
  }

  memories(): Memory[] {
    return this.db.query<Memory, []>("SELECT id, text, created_at AS createdAt FROM memories ORDER BY id").all();
  }

  addMemory(text: string): Memory {
    const same = this.memories().find((memory) => memory.text.toLowerCase() === text.toLowerCase());
    if (same) return same;
    const createdAt = new Date().toISOString();
    const { lastInsertRowid } = this.db.query("INSERT INTO memories (text, created_at) VALUES (?, ?)").run(text, createdAt);
    return { id: Number(lastInsertRowid), text, createdAt };
  }

  /** Deletes what he said yes to, and only while it still says what was read back to him. */
  forget(ticket: Ticket): number {
    const { memories } = this.gate.redeem(ticket, "memory.forget");
    const remove = this.db.query("DELETE FROM memories WHERE id = ? AND text = ?");
    return memories.reduce((count, memory) => count + remove.run(memory.id, memory.text).changes, 0);
  }

  timers(): SavedTimer[] {
    return this.db.query<SavedTimer, []>("SELECT id, device, label, started_at AS startedAt, ends_at AS endsAt, paused_left AS pausedLeft FROM timers ORDER BY ends_at").all();
  }

  /** Adds a timer, or writes over the one with its id. */
  saveTimer(timer: SavedTimer): void {
    this.db
      .query("INSERT OR REPLACE INTO timers (id, device, label, started_at, ends_at, paused_left) VALUES (?, ?, ?, ?, ?, ?)")
      .run(timer.id, timer.device, timer.label, timer.startedAt, timer.endsAt, timer.pausedLeft);
  }

  deleteTimer(id: string): void {
    this.db.query("DELETE FROM timers WHERE id = ?").run(id);
  }

  close(): void {
    this.db.close();
  }
}
