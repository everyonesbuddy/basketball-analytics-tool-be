/**
 * Encrypts bank access tokens before they're stored (AES-256-GCM).
 * Key: MONEY_ENCRYPTION_KEY, 64 hex characters (32 bytes). Make one with
 * node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
 */
const crypto = require("crypto");

function key() {
  const hex = process.env.MONEY_ENCRYPTION_KEY || "";
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) return null;
  return Buffer.from(hex, "hex");
}
const ready = () => Boolean(key());

/** "v1:iv:tag:data" (base64 parts). */
function seal(text) {
  const k = key();
  if (!k) throw new Error("MONEY_ENCRYPTION_KEY isn't set (64 hex characters).");
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", k, iv);
  const data = Buffer.concat([c.update(String(text), "utf8"), c.final()]);
  return ["v1", iv.toString("base64"), c.getAuthTag().toString("base64"), data.toString("base64")].join(":");
}

function open(sealed) {
  const k = key();
  if (!k) throw new Error("MONEY_ENCRYPTION_KEY isn't set (64 hex characters).");
  const [v, iv, tag, data] = String(sealed || "").split(":");
  if (v !== "v1") throw new Error("Unknown sealed format.");
  const d = crypto.createDecipheriv("aes-256-gcm", k, Buffer.from(iv, "base64"));
  d.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([d.update(Buffer.from(data, "base64")), d.final()]).toString("utf8");
}

module.exports = { ready, seal, open };
