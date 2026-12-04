// The secret store for development scripts (D-002): the only place a token may persist.
// - macOS: the Keychain, through /usr/bin/security.
// - Linux (F-250, added for a team developing on Linux): the kernel's persistent keyring of the user, through keyctl (package keyutils). The value
//   lives in kernel memory only, never in a file: it is lost at reboot and after the keyring's idle expiry
//   (/proc/sys/kernel/keys/persistent_keyring_expiry, 3 days by default, renewed at every use); then run npm run login again.
// Values go on stdin, never on a command line, so they never show up in ps.
import { spawnSync } from "node:child_process";

const SECURITY = "/usr/bin/security";
const NOT_FOUND = 44;
const KEYCTL = "keyctl";
// possessor: all; same user: all; group and others: nothing. The same Linux user reads it from any session (SSH, tmux).
const KEY_PERM = "0x3f3f0000";

type Backend = "mac" | "linux";

function backend(): Backend {
  if (process.platform === "darwin") return "mac";
  if (process.platform === "linux") return "linux";
  throw new Error("stored logins need the macOS Keychain or the Linux kernel keyring (D-002, F-250)");
}

/** The store's name, for the scripts' messages. */
export function secretStoreName(): string {
  return process.platform === "linux" ? "Linux kernel keyring" : "macOS Keychain";
}

function checkName(name: string): string {
  if (!/^[\w.:/@ -]+$/.test(name)) throw new Error(`invalid Keychain name: ${name}`);
  return name;
}

// ---------- Linux: keyctl ----------

function keyctl(args: string[], input?: string) {
  const r = spawnSync(KEYCTL, args, { input, encoding: "utf8" });
  if (r.error && (r.error as NodeJS.ErrnoException).code === "ENOENT") {
    throw new Error("keyctl not found: install it with sudo apt install keyutils (F-250)");
  }
  return r;
}

/** The user's persistent keyring, linked into the user keyring; asking for it renews its expiry. */
function persistentRing(): string {
  const r = keyctl(["get_persistent", "@u"]);
  const id = r.stdout?.trim();
  if (r.status !== 0 || !/^\d+$/.test(id ?? "")) throw new Error(`keyring not available (status ${r.status}): ${(r.stderr ?? "").trim().slice(0, 200)}`);
  return id!;
}

const description = (service: string, account: string) => `${checkName(service)}:${checkName(account)}`;

function linuxFind(ring: string, desc: string): string | undefined {
  const r = keyctl(["search", ring, "user", desc]);
  if (r.status !== 0) return undefined; // "Required key not available"
  const id = r.stdout.trim();
  return /^\d+$/.test(id) ? id : undefined;
}

function linuxSave(service: string, account: string, encoded: string): void {
  const ring = persistentRing();
  // padd replaces a key with the same type and description in that keyring
  const r = keyctl(["padd", "user", description(service, account), ring], encoded);
  const id = r.stdout?.trim();
  if (r.status !== 0 || !/^\d+$/.test(id ?? "")) {
    throw new Error(`keyring save failed (status ${r.status}): ${`${r.stderr ?? ""}`.replace(encoded, "…").trim().slice(0, 200)}`);
  }
  const p = keyctl(["setperm", id!, KEY_PERM]);
  if (p.status !== 0) throw new Error(`keyring setperm failed (status ${p.status}): ${p.stderr.trim().slice(0, 200)}`);
}

function linuxLoad(service: string, account: string): string | undefined {
  const ring = persistentRing();
  const id = linuxFind(ring, description(service, account));
  if (!id) return undefined;
  const r = keyctl(["pipe", id]);
  if (r.status !== 0) throw new Error(`keyring read failed (status ${r.status}): ${r.stderr.trim().slice(0, 200)}`);
  return r.stdout.trim();
}

function linuxDelete(service: string, account: string): boolean {
  const ring = persistentRing();
  const id = linuxFind(ring, description(service, account));
  if (!id) return false;
  const r = keyctl(["unlink", id, ring]);
  if (r.status !== 0) throw new Error(`keyring delete failed (status ${r.status}): ${r.stderr.trim().slice(0, 200)}`);
  return true;
}

// ---------- the store ----------

/** Adds or replaces a generic password. The value is stored base64url-encoded. */
export function keychainSave(service: string, account: string, value: string): void {
  const encoded = Buffer.from(value, "utf8").toString("base64url");
  if (backend() === "linux") return linuxSave(service, account, encoded);
  const command = `add-generic-password -U -s "${checkName(service)}" -a "${checkName(account)}" -w ${encoded}\n`;
  const r = spawnSync(SECURITY, ["-i"], { input: command, encoding: "utf8" });
  if (r.status !== 0 || /error|fail/i.test(`${r.stdout}${r.stderr}`)) {
    throw new Error(`Keychain save failed (status ${r.status}): ${`${r.stderr}${r.stdout}`.replace(encoded, "…").trim().slice(0, 200)}`);
  }
}

/** The stored value, or undefined when there is none. */
export function keychainLoad(service: string, account: string): string | undefined {
  if (backend() === "linux") {
    const encoded = linuxLoad(service, account);
    return encoded === undefined ? undefined : Buffer.from(encoded, "base64url").toString("utf8");
  }
  const r = spawnSync(SECURITY, ["find-generic-password", "-s", checkName(service), "-a", checkName(account), "-w"], { encoding: "utf8" });
  if (r.status === NOT_FOUND) return undefined;
  if (r.status !== 0) throw new Error(`Keychain read failed (status ${r.status}): ${r.stderr.trim().slice(0, 200)}`);
  return Buffer.from(r.stdout.trim(), "base64url").toString("utf8");
}

/** Deletes the item. Returns false when there was none. */
export function keychainDelete(service: string, account: string): boolean {
  if (backend() === "linux") return linuxDelete(service, account);
  const r = spawnSync(SECURITY, ["delete-generic-password", "-s", checkName(service), "-a", checkName(account)], { encoding: "utf8" });
  if (r.status === NOT_FOUND) return false;
  if (r.status !== 0) throw new Error(`Keychain delete failed (status ${r.status}): ${r.stderr.trim().slice(0, 200)}`);
  return true;
}
