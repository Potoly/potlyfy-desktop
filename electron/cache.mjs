import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

export class DiskRamCache {
  constructor(cacheDir, maxRam = 80) {
    this.cacheDir = cacheDir;
    this.maxRam = maxRam;
    this.ram = new Map();
    this.ready = fs.mkdir(cacheDir, { recursive: true }).catch(() => {});
  }

  _fileFor(key) {
    const hash = crypto.createHash('sha1').update(key).digest('hex');
    return path.join(this.cacheDir, `${hash}.json`);
  }

  async get(key, ttlMs = 15 * 60_000) {
    const ramHit = this.ram.get(key);
    if (ramHit) {
      return { data: ramHit.data, stale: Date.now() - ramHit.ts > ttlMs };
    }
    try {
      await this.ready;
      const raw = await fs.readFile(this._fileFor(key), 'utf8');
      const parsed = JSON.parse(raw);
      this._putRam(key, parsed);
      return { data: parsed.data, stale: Date.now() - parsed.ts > ttlMs };
    } catch {
      return null;
    }
  }

  _putRam(key, entry) {
    if (this.ram.has(key)) this.ram.delete(key);
    if (this.ram.size >= this.maxRam) {
      const oldest = this.ram.keys().next().value;
      if (oldest) this.ram.delete(oldest);
    }
    this.ram.set(key, entry);
  }

  set(key, data) {
    const entry = { ts: Date.now(), data };
    this._putRam(key, entry);
    this.ready
      .then(() => fs.writeFile(this._fileFor(key), JSON.stringify(entry), 'utf8'))
      .catch(() => {});
  }

  async clear() {
    this.ram.clear();
    try {
      const files = await fs.readdir(this.cacheDir);
      await Promise.all(files.map(f => fs.unlink(path.join(this.cacheDir, f)).catch(() => {})));
    } catch {}
  }
}
