// The Linux store of the development scripts (F-250): the kernel's persistent keyring, through keyctl.
// Runs only on Linux with keyutils installed; elsewhere it is skipped.
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { keychainDelete, keychainLoad, keychainSave, secretStoreName } from "../src/dev/keychain.js";

const hasKeyctl = process.platform === "linux" && spawnSync("keyctl", ["get_persistent", "@u"]).status === 0;

describe.skipIf(!hasKeyctl)("the Linux kernel keyring", () => {
  const service = `mia kit test ${process.pid}`;
  const account = "studio.example.com/hq";

  it("is named for the scripts' messages", () => {
    expect(secretStoreName()).toBe("Linux kernel keyring");
  });

  it("stores, replaces, reads and deletes a value, never on a command line", () => {
    const value = JSON.stringify({ refreshToken: "r-é/ü+=\n", userId: "ABC" });
    try {
      expect(keychainLoad(service, account)).toBeUndefined();
      keychainSave(service, account, "first");
      keychainSave(service, account, value);
      expect(keychainLoad(service, account)).toBe(value);
      expect(keychainDelete(service, account)).toBe(true);
      expect(keychainLoad(service, account)).toBeUndefined();
      expect(keychainDelete(service, account)).toBe(false);
    } finally {
      keychainDelete(service, account);
    }
  });

  it("refuses a name that could break out of its argument", () => {
    expect(() => keychainSave(service, 'a"; rm -rf /', "x")).toThrow(/invalid Keychain name/);
  });
});
