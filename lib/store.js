'use strict';
// A single JSON file on disk (data/store.json). Every change is written to a
// temporary file, flushed, then renamed over the old one, so a crash or power
// cut never leaves a half-written store. A dated copy is kept in
// data/backups/ once per day (the last 30 days are kept).

const fs = require('node:fs');
const path = require('node:path');
const { seed } = require('./seed');

class Store {
  constructor(dir) {
    this.dir = dir;
    this.file = path.join(dir, 'store.json');
    this.backupDir = path.join(dir, 'backups');
    this.data = null;
  }

  load() {
    fs.mkdirSync(this.dir, { recursive: true });
    fs.mkdirSync(this.backupDir, { recursive: true });
    if (fs.existsSync(this.file)) {
      this.data = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      // Fill in sections added by newer versions without touching existing ones.
      const fresh = seed();
      for (const key of Object.keys(fresh)) if (!(key in this.data)) this.data[key] = fresh[key];
      for (const key of Object.keys(fresh.settings)) if (!(key in this.data.settings)) this.data.settings[key] = fresh.settings[key];
      for (const h of this.data.holiday.items) if (!h.kind) h.kind = 'apparel';
      if ((this.data.version || 1) < 2) {
        // v2: colors are White, Red and Black only; stickers are no longer offered.
        this.data.colors = fresh.colors;
        this.data.holiday.items = this.data.holiday.items.filter((h) => h.shape !== 'sticker');
        this.data.version = 2;
      }
      if (this.data.version < 4) {
        // v3/v4: design groups, and the designs the owner added on Oct 28, 2026.
        for (const d of this.data.designs) if (!d.group) d.group = 'classic';
        const have = new Set(this.data.designs.map((d) => d.id));
        for (const d of fresh.designs) if (!have.has(d.id)) this.data.designs.push(d);
        this.data.version = 4;
      }
      if (this.data.version < 5) {
        // v5: built-in artwork is served as WebP.
        for (const d of this.data.designs) {
          const m = /^\/images\/designs\/([a-z0-9-]+)\.png$/.exec(d.image || '');
          if (m) d.image = `/images/designs/${m[1]}.webp`;
        }
        this.data.version = 5;
      }
      // The old default promised email updates, which need SMTP set up first.
      if (this.data.settings.pickupInfo === 'Orders are picked up at school. We will email you when your order is ready.') this.data.settings.pickupInfo = fresh.settings.pickupInfo;
    } else {
      this.data = seed();
      this.save();
    }
    return this.data;
  }

  save() {
    const tmp = `${this.file}.${process.pid}.tmp`;
    const fd = fs.openSync(tmp, 'w', 0o600);
    try {
      fs.writeFileSync(fd, JSON.stringify(this.data, null, 1));
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, this.file);
    this.dailyBackup();
  }

  dailyBackup() {
    const day = new Date().toISOString().slice(0, 10);
    const target = path.join(this.backupDir, `store-${day}.json`);
    if (fs.existsSync(target)) return;
    fs.copyFileSync(this.file, target);
    const old = fs.readdirSync(this.backupDir).filter((f) => /^store-\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
    for (const f of old.slice(0, Math.max(0, old.length - 30))) fs.unlinkSync(path.join(this.backupDir, f));
  }
}

module.exports = { Store };
