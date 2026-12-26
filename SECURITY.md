# Security

daybook is a static page that stores entries in the browser. Without a password they are stored as
plain text. With one, every entry is encrypted before it is stored.

Browser storage is per origin, so other pages on the same host can read the diary while it has no
password. With a password they cannot read the stored text, but they can still change this page and
catch the password when it is typed. After a password is set, the browser may keep old plain text on
disk for a while.

## Keys

One random 256-bit key encrypts all entries. It is stored only in wrapped form, twice:

| opened by | wrapped under a key from |
|---|---|
| the password | Argon2id, 64 MiB, 3 passes, one lane, random salt |
| the recovery code, 256 random bits | HKDF-SHA-256, random salt |

Changing the password wraps the same key again. If the password and the recovery code are both lost,
the entries cannot be recovered.

## Entries

Each save encrypts the text with AES-256-GCM under a fresh random 96-bit IV. The date is bound in as
associated data, so a ciphertext cannot be moved to another day. The date, the save times and the
length of an entry are stored as they are.

Turning encryption on or off writes all rows and the key header in one IndexedDB transaction. The
unsaved draft in localStorage is encrypted too. An entry whose ciphertext is damaged is reported and
never overwritten by a save.

Exported files are plain text.

## Locking

The diary locks after 10 minutes without input, or when you press "Lock". That drops the key and
everything decrypted, and takes the text off the page.

## The page

There are no third-party requests. A Content-Security-Policy in the page only allows scripts and
connections from its own origin, and the service worker checks the SHA-256 of every file before it
installs an update.

Argon2 comes from [hash-wasm](https://github.com/Daninet/hash-wasm), everything else is the browser's
WebCrypto.

To report a problem, open an issue without any real diary text in it.
