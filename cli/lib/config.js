import { randomBytes } from "node:crypto";
import {
  chmodSync,
  closeSync,
  constants,
  existsSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const CONFIG_DIR = join(homedir(), ".measurably");
const CONFIG_FILE = join(CONFIG_DIR, "config.json");

function ensureDir() {
  if (!existsSync(CONFIG_DIR)) {
    try {
      mkdirSync(CONFIG_DIR, { mode: 0o700 });
    } catch (error) {
      if (!(error instanceof Error) || !Reflect.has(error, "code") || error.code !== "EEXIST") {
        throw new Error("config_directory_unavailable");
      }
    }
  }

  let stat;
  try {
    stat = lstatSync(CONFIG_DIR);
  } catch {
    throw new Error("config_directory_unavailable");
  }
  if (stat.isSymbolicLink() || !stat.isDirectory()) {
    throw new Error("config_directory_unsafe");
  }
  if (typeof process.getuid === "function" && stat.uid !== process.getuid()) {
    throw new Error("config_directory_unsafe");
  }
  try {
    chmodSync(CONFIG_DIR, 0o700);
  } catch {
    throw new Error("config_directory_unavailable");
  }
}

function validateConfigFile() {
  let stat;
  try {
    stat = lstatSync(CONFIG_FILE);
  } catch (error) {
    if (error instanceof Error && Reflect.has(error, "code") && error.code === "ENOENT") {
      return false;
    }
    throw new Error("config_file_unavailable");
  }
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new Error("config_file_unsafe");
  }
  if (typeof process.getuid === "function" && stat.uid !== process.getuid()) {
    throw new Error("config_file_unsafe");
  }
  try {
    chmodSync(CONFIG_FILE, 0o600);
  } catch {
    throw new Error("config_file_unavailable");
  }
  return true;
}

function privateOpenFlags(baseFlags) {
  return baseFlags | (constants.O_NOFOLLOW || 0);
}

function syncConfigDirectory() {
  let fd;
  try {
    fd = openSync(CONFIG_DIR, constants.O_RDONLY);
    fsyncSync(fd);
  } catch {
    // Directory fsync is not supported on every platform. The file itself is
    // still flushed before the atomic rename.
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

export function loadConfig() {
  ensureDir();
  if (!validateConfigFile()) return {};
  let fd;
  try {
    fd = openSync(CONFIG_FILE, privateOpenFlags(constants.O_RDONLY));
    const parsed = JSON.parse(readFileSync(fd, "utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("config_invalid");
    }
    return parsed;
  } catch {
    throw new Error("config_invalid");
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

export function saveConfig(config) {
  ensureDir();
  validateConfigFile();
  const temporaryFile = join(CONFIG_DIR, `.config.json.${randomBytes(16).toString("hex")}.tmp`);
  let fd;
  try {
    fd = openSync(
      temporaryFile,
      privateOpenFlags(constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL),
      0o600
    );
    writeFileSync(fd, `${JSON.stringify(config, null, 2)}\n`, "utf8");
    fsyncSync(fd);
    closeSync(fd);
    fd = undefined;

    // Refuse unsafe existing destinations. A symlink introduced after this
    // check is replaced by rename rather than followed.
    validateConfigFile();
    renameSync(temporaryFile, CONFIG_FILE);
    chmodSync(CONFIG_FILE, 0o600);
    syncConfigDirectory();
  } catch (error) {
    if (fd !== undefined) closeSync(fd);
    try {
      unlinkSync(temporaryFile);
    } catch {
      // Nothing to clean up after a successful rename or failed create.
    }
    if (error instanceof Error && error.message.startsWith("config_")) throw error;
    throw new Error("config_write_failed");
  }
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
