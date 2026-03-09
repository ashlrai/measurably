import { readFileSync, writeFileSync, mkdirSync, existsSync } from "fs";
import { join } from "path";
import { homedir } from "os";

const CONFIG_DIR = join(homedir(), ".measurably");
const CONFIG_FILE = join(CONFIG_DIR, "config.json");

function ensureDir() {
  if (!existsSync(CONFIG_DIR)) mkdirSync(CONFIG_DIR, { recursive: true });
}

export function loadConfig() {
  ensureDir();
  if (!existsSync(CONFIG_FILE)) return {};
  try {
    return JSON.parse(readFileSync(CONFIG_FILE, "utf-8"));
  } catch {
    return {};
  }
}

export function saveConfig(config) {
  ensureDir();
  writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2));
}

export function getApiUrl() {
  const cfg = loadConfig();
  return cfg.apiUrl || "https://measurably.dev";
}

export function getToken() {
  const cfg = loadConfig();
  return cfg.token || null;
}

export function setToken(token) {
  const cfg = loadConfig();
  cfg.token = token;
  saveConfig(cfg);
}
