const DB_NAME = "dummy-second-ecdh";
const DB_VERSION = 1;
const STORE_NAME = "privateKeys";

function getKeyId(conversationId: string, userId: string): string {
  return `${conversationId}:${userId}`;
}

function openKeyDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) {
      reject(new Error("IndexedDB is unavailable"));
      return;
    }

    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE_NAME)) {
        database.createObjectStore(STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Failed to open key database"));
  });
}

export async function savePrivateCryptoKey(
  conversationId: string,
  userId: string,
  privateKey: CryptoKey
): Promise<void> {
  const database = await openKeyDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, "readwrite");
    transaction.objectStore(STORE_NAME).put(
      privateKey,
      getKeyId(conversationId, userId)
    );
    transaction.oncomplete = () => resolve();
    transaction.onerror = () =>
      reject(transaction.error || new Error("Failed to save private key"));
  });
  database.close();
}

export async function getPrivateCryptoKey(
  conversationId: string,
  userId: string
): Promise<CryptoKey | null> {
  const database = await openKeyDatabase();
  const key = await new Promise<CryptoKey | null>((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, "readonly");
    const request = transaction.objectStore(STORE_NAME).get(
      getKeyId(conversationId, userId)
    );
    request.onsuccess = () => resolve(request.result || null);
    request.onerror = () =>
      reject(request.error || new Error("Failed to read private key"));
  });
  database.close();
  return key;
}

export async function deletePrivateCryptoKey(
  conversationId: string,
  userId: string
): Promise<void> {
  const database = await openKeyDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, "readwrite");
    transaction.objectStore(STORE_NAME).delete(
      getKeyId(conversationId, userId)
    );
    transaction.oncomplete = () => resolve();
    transaction.onerror = () =>
      reject(transaction.error || new Error("Failed to delete private key"));
  });
  database.close();
}

export async function importPrivateJwk(
  jwkJson: string
): Promise<CryptoKey> {
  let jwk: JsonWebKey;
  try {
    jwk = JSON.parse(jwkJson);
  } catch {
    throw new Error("Private key must be valid JWK JSON");
  }
  if (
    jwk.kty !== "EC" ||
    jwk.crv !== "P-256" ||
    typeof jwk.d !== "string"
  ) {
    throw new Error("Private key must be a P-256 EC JWK");
  }

  return crypto.subtle.importKey(
    "jwk",
    jwk,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    ["deriveKey", "deriveBits"]
  );
}

export async function createIdentityKeyPair(
  conversationId: string,
  userId: string
): Promise<{ publicKey: string; privateKey: CryptoKey }> {
  const existingPrivateKey = await getPrivateCryptoKey(
    conversationId,
    `${userId}:identity`
  );
  if (existingPrivateKey) {
    const publicKey = await getIdentityPublicKey(
      conversationId,
      userId
    );
    if (publicKey) return { publicKey, privateKey: existingPrivateKey };
  }

  const pair = await crypto.subtle.generateKey(
    {
      name: "ECDSA",
      namedCurve: "P-256",
    },
    false,
    ["sign", "verify"]
  );
  const privateKey = pair.privateKey;
  await savePrivateCryptoKey(
    conversationId,
    `${userId}:identity`,
    privateKey
  );
  const publicSpki = await crypto.subtle.exportKey("spki", pair.publicKey);
  const publicKey = btoa(
    String.fromCharCode(...new Uint8Array(publicSpki))
  );
  localStorage.setItem(
    `ecdh_identity_public_${conversationId}_${userId}`,
    publicKey
  );
  return { publicKey, privateKey };
}

export async function getIdentityPublicKey(
  conversationId: string,
  userId: string
): Promise<string | null> {
  return localStorage.getItem(
    `ecdh_identity_public_${conversationId}_${userId}`
  );
}

export function getECDHBindingPayload(
  conversationId: string,
  userId: string,
  publicKey: string
): string {
  return `${conversationId}\n${userId}\n${publicKey}`;
}

export async function signECDHPublicKey(
  conversationId: string,
  userId: string,
  publicKey: string
): Promise<{ identityPublicKey: string; keySignature: string }> {
  const identity = await createIdentityKeyPair(conversationId, userId);
  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    identity.privateKey,
    new TextEncoder().encode(
      getECDHBindingPayload(conversationId, userId, publicKey)
    )
  );
  return {
    identityPublicKey: identity.publicKey,
    keySignature: btoa(
      String.fromCharCode(...new Uint8Array(signature))
    ),
  };
}

export async function verifyECDHBinding(
  conversationId: string,
  userId: string,
  publicKey: string,
  identityPublicKey: string,
  keySignature: string
): Promise<boolean> {
  if (
    !identityPublicKey ||
    !keySignature ||
    typeof identityPublicKey !== "string" ||
    typeof keySignature !== "string"
  ) return false;

  try {
    const identitySpki = Uint8Array.from(atob(identityPublicKey), char =>
      char.charCodeAt(0)
    );
    const signature = Uint8Array.from(atob(keySignature), char =>
      char.charCodeAt(0)
    );
    const identityKey = await crypto.subtle.importKey(
      "spki",
      identitySpki,
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"]
    );
    return await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      identityKey,
      signature,
      new TextEncoder().encode(
        getECDHBindingPayload(conversationId, userId, publicKey)
      )
    );
  } catch {
    return false;
  }
}
