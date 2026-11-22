// @ts-nocheck
// --- ECDH + AES-GCM Encryption Helper ---
import {
  getPrivateCryptoKey,
  savePrivateCryptoKey,
  importPrivateJwk,
} from "./ecdhKeyStore";
import { signECDHPublicKey } from "./ecdhKeyStore";

// Import shared corruption utilities
import { addCorruption, removeCorruption } from "./corruptionUtils";

// --- ECDH (P-256) Key Generation ---
export async function generateKeyPair(
  conversationId?: string,
  userId?: string
): Promise<any> {
  // Check if crypto.subtle is available (requires HTTPS or localhost)
  if (!window.crypto || !window.crypto.subtle) {
    throw new Error('Web Crypto API is not available. ECDH encryption requires HTTPS or localhost. Please use Backend encryption method instead, or switch to HTTPS.');
  }

  // Generate ECDH key pair (P-256)
  const keyPair = await window.crypto.subtle.generateKey(
    {
      name: "ECDH",
      namedCurve: "P-256",
    },
    false,
    ["deriveKey", "deriveBits"]
  );

  // Export public key as raw, then Base64
  const publicKeyRaw = await window.crypto.subtle.exportKey(
    "raw",
    keyPair.publicKey
  );
  const publicKeyBase64 = btoa(
    String.fromCharCode(...new Uint8Array(publicKeyRaw))
  );

  if (conversationId && userId) {
    await savePrivateCryptoKey(
      conversationId,
      userId,
      keyPair.privateKey
    );
  }
  const identity =
    conversationId && userId
      ? await signECDHPublicKey(conversationId, userId, publicKeyBase64)
      : { identityPublicKey: null, keySignature: null };
  return {
    publicKey: publicKeyBase64,
    privateKey: null,
    privateKeyId: conversationId && userId
      ? `${conversationId}:${userId}`
      : null,
    publicKeyForBackend: publicKeyBase64,
    ...identity,
  };
}

export async function importPrivateKey(
  conversationId: string,
  userId: string,
  jwkJson: string
): Promise<CryptoKey> {
  const privateKey = await importPrivateJwk(jwkJson);
  await savePrivateCryptoKey(conversationId, userId, privateKey);
  return privateKey;
}

export async function derivePublicKeyForPrivateJwk(
  jwkJson: string
): Promise<string> {
  const jwk = JSON.parse(jwkJson);
  if (!jwk.x || !jwk.y) {
    throw new Error("Private JWK is missing P-256 public coordinates");
  }
  const decode = (value: string): Uint8Array => {
    const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
    return Uint8Array.from(atob(padded), char => char.charCodeAt(0));
  };
  const raw = new Uint8Array(65);
  raw[0] = 4;
  raw.set(decode(jwk.x), 1);
  raw.set(decode(jwk.y), 33);
  return btoa(String.fromCharCode(...raw));
}

// --- ECDH + AES-GCM Encryption Helper ---
export async function encryptMessage(conversationId: any, text: any, currentUserId: any, otherUserId: any): Promise<any> {
  // Check if crypto.subtle is available (requires HTTPS or localhost)
  if (!window.crypto || !window.crypto.subtle) {
    throw new Error('Web Crypto API is not available. ECDH encryption requires HTTPS or localhost.');
  }

  // console.log('🔐 Encryption Debug:', { conversationId, currentUserId, otherUserId });

  // Import storage functions
  const { getOrFetchParticipantKey } = await import('./messageEncryptionHelperFuction.ts');
  const ourPrivateKey = await getPrivateCryptoKey(conversationId, currentUserId);

  if (!ourPrivateKey) {
    throw new Error("Missing non-extractable private key for encryption");
  }

  // ALWAYS force refresh from server to get latest public key (ignores cache)
  const theirPublicKeyBase64 = await getOrFetchParticipantKey(
    conversationId, 
    otherUserId, 
    currentUserId, 
    true // Force refresh from server to get latest key
  );
  
  // console.log('🔑 Encryption Keys Retrieved:', { hasOurPrivateKey: !!ourKeys.privateKey, hasTheirPublicKey: !!theirPublicKeyBase64, theirPublicKeyLength: theirPublicKeyBase64?.length, forcedRefresh: true });
  
  if (!theirPublicKeyBase64) {
    throw new Error("Missing recipient's public key for encryption");
  }

  // Import their public key
  const theirPublicKeyRaw = Uint8Array.from(atob(theirPublicKeyBase64), (c) =>
    c.charCodeAt(0)
  );
  const theirPublicKey = await window.crypto.subtle.importKey(
    "raw",
    theirPublicKeyRaw,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    []
  );

  // Generate random salt
  const salt = window.crypto.getRandomValues(new Uint8Array(16));

  // Derive shared secret
  const sharedSecret = await window.crypto.subtle.deriveBits(
    {
      name: "ECDH",
      public: theirPublicKey,
    },
    ourPrivateKey,
    256
  );

  // HKDF to derive AES-GCM key
  const aesKey = await window.crypto.subtle.importKey(
    "raw",
    new Uint8Array(sharedSecret),
    "HKDF",
    false,
    ["deriveKey"]
  );
  const derivedKey = await window.crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: salt,
      info: new Uint8Array([]),
    },
    aesKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );

  // Generate random IV
  const iv = window.crypto.getRandomValues(new Uint8Array(12));

  // Encrypt message
  const encoder = new TextEncoder();
  const ciphertextBuffer = await window.crypto.subtle.encrypt(
    {
      name: "AES-GCM",
      iv: iv,
    },
    derivedKey,
    encoder.encode(text)
  );

  // Convert to Base64
  const ciphertextBase64 = btoa(String.fromCharCode(...new Uint8Array(ciphertextBuffer)));

  // Return ciphertext, iv, salt as Base64, plus original plaintext for own message storage
  return {
    ciphertext: ciphertextBase64,
    iv: btoa(String.fromCharCode(...iv)),
    salt: btoa(String.fromCharCode(...salt)),
    plaintext: text, // Include plaintext so sender can store it for their own reference
  };
}

// --- ECDH + AES-GCM Decryption Helper (ID-based wrapper with fallback) ---
export async function decryptMessage(conversationId: any, payload: any, senderUserId: any, currentUserId: any): Promise<any> {
  // Check if crypto.subtle is available (requires HTTPS or localhost)
  if (!window.crypto || !window.crypto.subtle) {
    throw new Error('Web Crypto API is not available. ECDH decryption requires HTTPS or localhost.');
  }

  // console.log('🔓 Decryption Debug:', { conversationId, senderUserId, currentUserId, payload });

  // Import storage functions
  const {
    getParticipantAllKeys,
    getParticipantActiveKey,
    isParticipantPublicKeyVerified,
  } = await import('./messageEncryptionHelperFuction.ts');

  const ourPrivateKey = await getPrivateCryptoKey(conversationId, currentUserId);

  if (!ourPrivateKey) {
    const error = `Missing non-extractable private key for decryption`;
    console.error('❌', error);
    throw new Error(error);
  }

  // Get all stored keys for sender (for fallback)
  const allSenderKeys = getParticipantAllKeys(conversationId, currentUserId, senderUserId);
  
  // console.log('🔑 Decryption Keys Available:', { hasOurPrivateKey: !!ourKeys.privateKey, senderKeysCount: allSenderKeys.length });

  if (allSenderKeys.length === 0) {
    const senderPublicKey = getParticipantActiveKey(
      conversationId,
      currentUserId,
      senderUserId
    );
    if (
      senderPublicKey &&
      !isParticipantPublicKeyVerified(
        conversationId,
        senderUserId,
        senderPublicKey
      )
    ) {
      throw new Error(
        "Verify the sender's public-key fingerprint out of band before decrypting ECDH messages"
      );
    }
    const error = `No keys found for sender ${senderUserId}`;
    console.error('❌', error);
    throw new Error(error);
  }

  // Try decryption with each key, starting with active/newest
  let lastError = null;
  
  for (const keyData of allSenderKeys) {
    try {
      const { verifyECDHBinding } = await import('./ecdhKeyStore');
      const bindingValid = await verifyECDHBinding(
        conversationId,
        senderUserId,
        keyData.publicKey,
        keyData.identityPublicKey,
        keyData.keySignature
      );
      if (!bindingValid) {
        throw new Error(
          "ECDH public key identity signature is invalid"
        );
      }
      // console.log(`🔄 Trying decryption with key version ${keyData.keyVersion}...`);
      const decrypted = await decryptMessageWithKeys(
        ourPrivateKey,
        keyData.publicKey, 
        payload,
        conversationId // Pass conversationId for corruption removal
      );
      // console.log(`✅ Successfully decrypted with key version ${keyData.keyVersion}`);
      return decrypted;
    } catch (error) {
      // console.warn(`⚠️ Decryption failed with key version ${keyData.keyVersion}:`, error.message);
      lastError = error;
      // Continue to next key
    }
  }

  // If we get here, all keys failed
  console.error('❌ All decryption attempts failed');
  throw lastError || new Error('Failed to decrypt message with any available keys');
}

// --- ECDH + AES-GCM Decryption Helper (raw keys) ---
export async function decryptMessageWithKeys(
  ourPrivateKey: CryptoKey,
  theirPublicKeyBase64: any,
  payload: any,
  conversationId: any = null // Optional: for corruption removal
): Promise<any> {
  // Check if crypto.subtle is available (requires HTTPS or localhost)
  if (!window.crypto || !window.crypto.subtle) {
    throw new Error('Web Crypto API is not available. ECDH decryption requires HTTPS or localhost.');
  }

  // Import their public key
  const theirPublicKeyRaw = Uint8Array.from(atob(theirPublicKeyBase64), (c) =>
    c.charCodeAt(0)
  );
  const theirPublicKey = await window.crypto.subtle.importKey(
    "raw",
    theirPublicKeyRaw,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    []
  );

  // Decode salt and iv from payload
  const salt = Uint8Array.from(atob(payload.salt), (c) => c.charCodeAt(0));
  const iv = Uint8Array.from(atob(payload.iv), (c) => c.charCodeAt(0));

  // Derive shared secret
  const sharedSecret = await window.crypto.subtle.deriveBits(
    {
      name: "ECDH",
      public: theirPublicKey,
    },
    ourPrivateKey,
    256
  );

  // HKDF to derive AES-GCM key
  const aesKey = await window.crypto.subtle.importKey(
    "raw",
    new Uint8Array(sharedSecret),
    "HKDF",
    false,
    ["deriveKey"]
  );
  const derivedKey = await window.crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: salt,
      info: new Uint8Array([]),
    },
    aesKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );

  // Decode ciphertext from payload
  let ciphertext;
  try {
    // Validate that ciphertext is a valid base64 string
    if (!payload.ciphertext || typeof payload.ciphertext !== 'string') {
      throw new Error('Invalid ciphertext: not a string');
    }

    // Basic base64 validation (should only contain valid base64 characters)
    const base64Regex = /^[A-Za-z0-9+/]*={0,2}$/;
    if (!base64Regex.test(payload.ciphertext)) {
      console.error('❌ Base64 validation failed:', {
        ciphertext: payload.ciphertext,
        length: payload.ciphertext.length,
        invalidChars: payload.ciphertext.split('').filter(c => !base64Regex.test(c)).join(','),
        charCodes: payload.ciphertext.split('').map(c => `${c}:${c.charCodeAt(0)}`).join(' ')
      });
      throw new Error('Invalid ciphertext: not valid base64 format');
    }

    ciphertext = Uint8Array.from(atob(payload.ciphertext), (c) =>
      c.charCodeAt(0)
    );
  } catch (decodeError) {
    console.error('❌ Base64 decode error:', decodeError.message, {
      ciphertext: cleanPayload.ciphertext?.substring(0, 50) + '...',
      ciphertextLength: cleanPayload.ciphertext?.length
    });
    throw new Error(`Failed to decode ciphertext: ${decodeError.message}`);
  }

  // Decrypt
  try {
    const decryptedBuffer = await window.crypto.subtle.decrypt(
      {
        name: "AES-GCM",
        iv: iv,
      },
      derivedKey,
      ciphertext
    );
    const decoder = new TextDecoder();
    return decoder.decode(decryptedBuffer);
  } catch (decryptError) {
    console.error('❌ AES-GCM Decryption failed:', decryptError);
    console.error('This usually means the keys used for encryption dont match the keys used for decryption.');
    console.error('Possible causes:');
    console.error('1. The sender encrypted with an OLD version of your public key');
    console.error('2. Your keys were regenerated after the message was encrypted');
    console.error('3. The wrong participant public key is being used');
    throw new Error(`Decryption failed: ${decryptError.message}. Keys may be mismatched - try clearing localStorage and regenerating keys.`);
  }
}

// --- Encrypt plaintext for own storage (using own key pair) ---
export async function encryptForOwnStorage(conversationId: any, text: any, userId: any): Promise<any> {
  const { getUserPublicKey } = await import('./messageEncryptionHelperFuction.ts');
  const ourPublicKeyBase64 = getUserPublicKey(conversationId, userId);
  const ourPrivateKey = await getPrivateCryptoKey(conversationId, userId);

  if (!ourPrivateKey || !ourPublicKeyBase64) {
    throw new Error("Cannot store own message without encryption keys");
  }

  const encrypted = await encryptMessageWithKeys(ourPrivateKey, ourPublicKeyBase64, text);
  return JSON.stringify(encrypted);
}

// --- Decrypt from own storage (using own key pair) ---
export async function decryptFromOwnStorage(conversationId: any, encryptedData: any, userId: any): Promise<any> {
  try {
    // Try to parse as JSON (encrypted)
    const payload = typeof encryptedData === 'string' ? JSON.parse(encryptedData) : encryptedData;
    
    if (!payload.ciphertext || !payload.iv || !payload.salt) {
      throw new Error("Stored own message is not encrypted");
    }
    
    // Get our own keys
    const { getUserPublicKey } = await import('./messageEncryptionHelperFuction.ts');
    const ourPublicKeyBase64 = getUserPublicKey(conversationId, userId);
    const ourPrivateKey = await getPrivateCryptoKey(conversationId, userId);
    
    if (!ourPrivateKey || !ourPublicKeyBase64) {
      throw new Error("Cannot decrypt stored own message without encryption keys");
    }
    
    // Decrypt using our own key pair
    const decrypted = await decryptMessageWithKeys(ourPrivateKey, ourPublicKeyBase64, payload);
    return decrypted;
  } catch (error) {
    console.error('Failed to decrypt from own storage:', error);
    throw error;
  }
}

// --- Helper to encrypt message with raw keys (reusable) ---
async function encryptMessageWithKeys(ourPrivateKey: CryptoKey, publicKeyBase64: any, text: any): Promise<any> {
  // Import public key
  const publicKeyRaw = Uint8Array.from(atob(publicKeyBase64), (c) =>
    c.charCodeAt(0)
  );
  const publicKey = await window.crypto.subtle.importKey(
    "raw",
    publicKeyRaw,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    []
  );

  // Generate random salt and IV
  const salt = window.crypto.getRandomValues(new Uint8Array(16));
  const iv = window.crypto.getRandomValues(new Uint8Array(12));

  // Derive shared secret
  const sharedSecret = await window.crypto.subtle.deriveBits(
    {
      name: "ECDH",
      public: publicKey,
    },
    ourPrivateKey,
    256
  );

  // HKDF to derive AES-GCM key
  const aesKey = await window.crypto.subtle.importKey(
    "raw",
    new Uint8Array(sharedSecret),
    "HKDF",
    false,
    ["deriveKey"]
  );
  const derivedKey = await window.crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: salt,
      info: new Uint8Array([]),
    },
    aesKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt"]
  );

  // Encrypt message
  const encoder = new TextEncoder();
  const ciphertextBuffer = await window.crypto.subtle.encrypt(
    {
      name: "AES-GCM",
      iv: iv,
    },
    derivedKey,
    encoder.encode(text)
  );

  return {
    ciphertext: btoa(String.fromCharCode(...new Uint8Array(ciphertextBuffer))),
    iv: btoa(String.fromCharCode(...iv)),
    salt: btoa(String.fromCharCode(...salt)),
  };
}

// ...existing storage helpers (unchanged)
