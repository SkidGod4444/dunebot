import fs from "node:fs";
import path from "node:path";

// Where Clerk keeps the signed-in session for the sign-in window: one file of its own, each value
// encrypted with the system's keystore (Keychain, DPAPI, libsecret/KWallet). The sign-in page runs
// Clerk's script from Clerk's servers, and that script can ask for any key by name, so only Clerk's
// own keys (__clerk_…) are kept or handed out; nothing of Hope's is ever in this file.
// With no keystore (or Linux's "basic_text", a fixed key anyone can read), nothing is written:
// the session lasts until Hope quits.

const isClerkKey = (key) => typeof key === "string" && /^__clerk_[a-z0-9_]{1,64}$/.test(key);

export function clerkStorage({ file, safeStorage }) {
  const memory = new Map();
  const canEncrypt = () => {
    try {
      if (!safeStorage.isEncryptionAvailable()) return false;
      const backend = safeStorage.getSelectedStorageBackend?.();
      return backend !== "basic_text" && backend !== "unknown";
    } catch {
      return false;
    }
  };
  const read = () => {
    try {
      const data = JSON.parse(fs.readFileSync(file, "utf8"));
      return data && typeof data === "object" && !Array.isArray(data) ? data : {};
    } catch {
      return {};
    }
  };
  const write = (data) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
    fs.renameSync(tmp, file);
  };

  return {
    getItem(key) {
      if (!isClerkKey(key)) return null;
      if (memory.has(key)) return memory.get(key);
      if (!canEncrypt()) return null;
      const stored = read()[key];
      if (typeof stored !== "string") return null;
      try {
        const value = safeStorage.decryptString(Buffer.from(stored, "base64"));
        memory.set(key, value);
        return value;
      } catch {
        return null; // made on another machine or by another build: as if signed out
      }
    },
    setItem(key, value) {
      if (!isClerkKey(key) || typeof value !== "string") return;
      memory.set(key, value);
      if (!canEncrypt()) return;
      const data = read();
      data[key] = safeStorage.encryptString(value).toString("base64");
      write(data);
    },
    removeItem(key) {
      if (!isClerkKey(key)) return;
      memory.delete(key);
      const data = read();
      if (!(key in data)) return;
      delete data[key];
      write(data);
    },
  };
}
