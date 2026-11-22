import Conversation from "../../common/models/conversationModel.js";
import { isValidObjectId } from "mongoose";
import { createPublicKey, verify } from "node:crypto";

function base64ToBytes(value) {
  if (typeof value !== "string" || value.length > 65536) return null;
  try {
    return Buffer.from(value, "base64");
  } catch {
    return null;
  }
}

function derEncodeEcSignature(p1363Signature) {
  if (!Buffer.isBuffer(p1363Signature) || p1363Signature.length !== 64) {
    return null;
  }
  const r = p1363Signature.subarray(0, 32);
  const s = p1363Signature.subarray(32, 64);
  const derInteger = (bytes) => {
    let normalized = bytes;
    while (normalized.length > 1 && normalized[0] === 0) {
      normalized = normalized.subarray(1);
    }
    const content = normalized[0] & 0x80
      ? Buffer.concat([Buffer.from([0]), normalized])
      : normalized;
    return Buffer.concat([Buffer.from([0x02, content.length]), content]);
  };
  const sequence = Buffer.concat([derInteger(r), derInteger(s)]);
  return Buffer.concat([
    Buffer.from([0x30, sequence.length]),
    sequence,
  ]);
}

function verifyIdentityBinding({
  conversationId,
  userId,
  publicKey,
  identityPublicKey,
  keySignature,
}) {
  const publicKeyBytes = base64ToBytes(publicKey);
  const identityBytes = base64ToBytes(identityPublicKey);
  const signatureBytes = base64ToBytes(keySignature);
  if (!publicKeyBytes || !identityBytes || !signatureBytes) return false;
  if (publicKeyBytes.length !== 65 || publicKeyBytes[0] !== 4) return false;

  try {
    const publicKeyObject = createPublicKey({
      key: identityBytes,
      format: "der",
      type: "spki",
    });
    const signatureDer = derEncodeEcSignature(signatureBytes);
    if (!signatureDer) return false;
    const payload = Buffer.from(
      `${conversationId}\n${userId}\n${publicKey}`,
      "utf8"
    );
    return verify("sha256", payload, publicKeyObject, signatureDer);
  } catch {
    return false;
  }
}

// Exchange public key for a specific conversation
export const exchangeConversationKey = async (req, res) => {

  try {
    const userId = req.user._id;
    const { conversationId } = req.params;

    // Ensure publicKey is declared before assignment to avoid ReferenceError
    let publicKey;

    let identityPublicKey;
    let keySignature;
    if (typeof req.body === 'string') {
      publicKey = req.body;
    } else if (Buffer.isBuffer(req.body)) {
      publicKey = req.body.toString();
    } else if (typeof req.body === 'object' && req.body.publicKey) {
      publicKey = req.body.publicKey;
      identityPublicKey = req.body.identityPublicKey;
      keySignature = req.body.keySignature;
    } else {
      publicKey = undefined;
    }
  // Optionally validate publicKey
  if (!publicKey || typeof publicKey !== 'string') {

    return res.status(400).json({
      success: false,
      message: 'Public key is required and must be a string'
    });
  }
  if (
    typeof identityPublicKey !== "string" ||
    typeof keySignature !== "string"
  ) {
    return res.status(400).json({
      success: false,
      message: "Identity public key and signature are required"
    });
  }
// console.log(conversationId)
    // Handle "empty" conversation ID (no active conversation state)
    if (conversationId === "empty") {
      return res.status(400).json({
        success: false,
        message: "Cannot exchange keys for empty conversation"
      });
    }

    if (!isValidObjectId(conversationId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid conversation ID format"
      });
    }

    const conversation = await Conversation.findById(conversationId);
    
    if (!conversation) {
      return res.status(404).json({
        success: false,
        message: "Conversation not found"
      });
    }

    // Check if user is participant
    const isParticipant = conversation.participants.some(
      (participantId) => participantId.toString() === userId.toString()
    );

    if (!isParticipant) {
      return res.status(403).json({
        success: false,
        message: "You are not a participant in this conversation"
      });
    }

    const verifiedBinding = verifyIdentityBinding({
      conversationId,
      userId: userId.toString(),
      publicKey,
      identityPublicKey,
      keySignature,
    });
    if (!verifiedBinding) {
      return res.status(400).json({
        success: false,
        message: "ECDH public key signature is invalid"
      });
    }


    // Generate unique key identifier
    const keyId = `key_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    
    // Initialize keyExchange if not exists
    if (!conversation.keyExchange) {
      conversation.keyExchange = {
        status: "none",
        participants: new Map(),
        createdAt: null,
        lastActivity: null
      };
    }

    // Ensure participants Map exists
    if (!conversation.keyExchange.participants) {
      conversation.keyExchange.participants = new Map();
    }

    // Get current version or start at 1
    const currentParticipant = conversation.keyExchange.participants.get(userId.toString());
    let currentVersion = 0;

    if (currentParticipant) {
      // Get version from current key (single key storage now)
      currentVersion = currentParticipant.keyVersion || 0;
    }

    // Store single active key (no history)
    const newKey = {
      publicKey: publicKey,
      identityPublicKey,
      keySignature,
      keyId: keyId,
      keyVersion: currentVersion + 1,
      exchangedAt: new Date(),
      isActive: true
    };

    // Update user's key for this conversation (single key, no array)
    conversation.keyExchange.participants.set(userId.toString(), newKey);

    // Update status based on participants
    const totalParticipants = conversation.participants.length;
    const participantsWithKeys = conversation.keyExchange.participants.size;

    if (participantsWithKeys === 1) {
      conversation.keyExchange.status = "partial";
    } else if (participantsWithKeys === totalParticipants) {
      conversation.keyExchange.status = "complete";
    }

    // Set timestamps
    if (!conversation.keyExchange.createdAt) {
      conversation.keyExchange.createdAt = new Date();
    }
    conversation.keyExchange.lastActivity = new Date();

    // Mark the path as modified to ensure Mongoose saves the Map
    conversation.markModified('keyExchange');
    conversation.markModified('keyExchange.participants');

    await conversation.save();

  // console.log('✅ Conversation saved successfully');

    res.status(200).json({
      success: true,
      message: "Public key exchanged successfully",
      data: {
        conversationId: conversationId,
        keyId: keyId,
        keyVersion: currentVersion + 1,
        exchangeStatus: conversation.keyExchange.status,
        participantsWithKeys: participantsWithKeys,
        totalParticipants: totalParticipants
      }
    });

  } catch (error) {
    console.error("❌ Exchange conversation key error:", error);
    console.error("Error stack:", error.stack);
    console.error("Error name:", error.name);
    
    // Handle validation errors specifically
    if (error.name === 'ValidationError') {
      console.error("Validation errors:", error.errors);
      return res.status(400).json({
        success: false,
        message: "Validation error",
        errors: Object.keys(error.errors).map(key => ({
          field: key,
          message: error.errors[key].message
        }))
      });
    }
    
    res.status(500).json({
      success: false,
      message: "Internal server error",
      error: error.message
    });
  }
};

// Get participant's public key for a conversation
export const getParticipantKey = async (req, res) => {
  try {
    const currentUserId = req.user._id;
    const { conversationId, userId } = req.params;

    // Handle "empty" conversation ID (no active conversation state)
    if (conversationId === "empty") {
      return res.status(400).json({
        success: false,
        message: "Cannot get participant key for empty conversation"
      });
    }

    if (!isValidObjectId(conversationId) || !isValidObjectId(userId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid conversation ID or user ID format"
      });
    }

    // Find conversation and verify current user is participant
    const conversation = await Conversation.findById(conversationId)
      .populate('participants', '_id name');
    
    if (!conversation) {

      return res.status(404).json({
        success: false,
        message: "Conversation not found"
      });
    }


    // Check if current user is participant
    const isCurrentUserParticipant = conversation.participants.some(
      (participant) => participant._id.toString() === currentUserId.toString()
    );

    if (!isCurrentUserParticipant) {
  console.log('❌ Current user is not a participant');
      return res.status(403).json({
        success: false,
        message: "You are not a participant in this conversation"
      });
    }

    // Check if requested user is participant
    const targetUser = conversation.participants.find(
      (participant) => participant._id.toString() === userId.toString()
    );

    if (!targetUser) {
  console.log('❌ Requested user is not a participant');
      return res.status(404).json({
        success: false,
        message: "Requested user is not a participant in this conversation"
      });
    }

    // Get user's public key for this conversation
    const userKeyData = conversation.keyExchange?.participants?.get(userId.toString());

    if (!userKeyData) {
      console.log('❌ No public key found for user');
      return res.status(404).json({
        success: false,
        message: "No public key found for this user in this conversation"
      });
    }

    // Single key format (simplified - no history)
    const keyInfo = {
      publicKey: userKeyData.publicKey,
      identityPublicKey: userKeyData.identityPublicKey,
      keySignature: userKeyData.keySignature,
      keyId: userKeyData.keyId,
      keyVersion: userKeyData.keyVersion,
      exchangedAt: userKeyData.exchangedAt,
      isActive: userKeyData.isActive
    };

    res.status(200).json({
      success: true,
      message: "Participant key retrieved successfully",
      data: {
        conversationId: conversationId,
        userId: userId,
        userName: targetUser.name,
        ...keyInfo
      }
    });

  } catch (error) {
    console.error("Get participant key error:", error);
    res.status(500).json({
      success: false,
      message: "Internal server error",
      error: error.message
    });
  }
};

// Get all participants' keys for a conversation
export const getConversationKeys = async (req, res) => {
  try {
    const currentUserId = req.user._id;
    const { conversationId } = req.params;

    // Handle "empty" conversation ID (no active conversation state)
    if (conversationId === "empty") {
      return res.status(200).json({
        success: true,
        message: "No active conversation",
        data: {
          keys: []
        }
      });
    }

    if (!isValidObjectId(conversationId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid conversation ID format"
      });
    }

    // Find conversation and verify current user is participant
    const conversation = await Conversation.findById(conversationId)
      .populate('participants', '_id name');
    
    if (!conversation) {
      return res.status(404).json({
        success: false,
        message: "Conversation not found"
      });
    }

    // Check if current user is participant
    const isCurrentUserParticipant = conversation.participants.some(
      (participant) => participant._id.toString() === currentUserId.toString()
    );

    if (!isCurrentUserParticipant) {
      return res.status(403).json({
        success: false,
        message: "You are not a participant in this conversation"
      });
    }

    // Collect all participants' keys EXCEPT the current user.
    // Return as an array suitable for group messaging (no userName required).
    const participantKeys = [];

    const participantsMap = conversation.keyExchange?.participants;

    if (participantsMap) {
      // Support both Map (when stored that way) and plain object
      if (participantsMap instanceof Map) {
        for (const [userId, keyData] of participantsMap.entries()) {
          if (userId === currentUserId.toString()) continue; // skip self
          if (!keyData) continue;

          // Single key format only
          if (keyData.publicKey) {
            participantKeys.push({
              userId: userId,
              publicKey: keyData.publicKey,
              identityPublicKey: keyData.identityPublicKey,
              keySignature: keyData.keySignature,
              keyId: keyData.keyId,
              keyVersion: keyData.keyVersion,
              exchangedAt: keyData.exchangedAt,
              isActive: keyData.isActive
            });
          }
        }
      } else if (typeof participantsMap === 'object') {
        for (const [userId, keyData] of Object.entries(participantsMap)) {
          if (userId === currentUserId.toString()) continue; // skip self
          if (!keyData) continue;

          // Single key format only
          if (keyData.publicKey) {
            participantKeys.push({
              userId: userId,
              publicKey: keyData.publicKey,
              identityPublicKey: keyData.identityPublicKey,
              keySignature: keyData.keySignature,
              keyId: keyData.keyId,
              keyVersion: keyData.keyVersion,
              exchangedAt: keyData.exchangedAt,
              isActive: keyData.isActive
            });
          }
        }
      }
    }

    res.status(200).json({
      success: true,
      message: "Conversation keys retrieved successfully",
      data: {
        conversationId: conversationId,
        exchangeStatus: conversation.keyExchange?.status || "none",
        totalParticipants: conversation.participants.length,
        // participantsWithKeys here refers to OTHER participants (excluding the requester)
        participantsWithKeys: participantKeys.length,
        keys: participantKeys,
        createdAt: conversation.keyExchange?.createdAt,
        lastActivity: conversation.keyExchange?.lastActivity
      }
    });

  } catch (error) {
    console.error("Get conversation keys error:", error);
    res.status(500).json({
      success: false,
      message: "Internal server error",
      error: error.message
    });
  }
};

// Rotate user's key for a specific conversation
export const rotateConversationKey = async (req, res) => {
  try {
    const userId = req.user._id;
    const { conversationId } = req.params;
    const {
      newPublicKey,
      identityPublicKey,
      keySignature,
    } = req.body;

    // Handle "empty" conversation ID (no active conversation state)
    if (conversationId === "empty") {
      return res.status(400).json({
        success: false,
        message: "Cannot rotate key for empty conversation"
      });
    }

    if (!isValidObjectId(conversationId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid conversation ID format"
      });
    }

    if (!newPublicKey || typeof newPublicKey !== "string") {
      return res.status(400).json({
        success: false,
        message: "New public key is required and must be a string"
      });
    }

    // Find conversation and verify user is participant
    const conversation = await Conversation.findById(conversationId);
    
    if (!conversation) {
      return res.status(404).json({
        success: false,
        message: "Conversation not found"
      });
    }

    // Check if user is participant
    const isParticipant = conversation.participants.some(
      (participantId) => participantId.toString() === userId.toString()
    );

    if (!isParticipant) {
      return res.status(403).json({
        success: false,
        message: "You are not a participant in this conversation"
      });
    }

    const verifiedBinding = verifyIdentityBinding({
      conversationId,
      userId: userId.toString(),
      publicKey: newPublicKey,
      identityPublicKey,
      keySignature,
    });
    if (!verifiedBinding) {
      return res.status(400).json({
        success: false,
        message: "ECDH public key signature is invalid"
      });
    }

    // Check if user has existing key
    const currentKeyData = conversation.keyExchange?.participants?.get(userId.toString());
    
    if (!currentKeyData) {
      return res.status(404).json({
        success: false,
        message: "No existing key found for rotation. Use key exchange first."
      });
    }

    // Generate new key identifier
    const newKeyId = `key_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    
    // Update with rotated key
    conversation.keyExchange.participants.set(userId.toString(), {
      ...currentKeyData,
      publicKey: newPublicKey,
      identityPublicKey,
      keySignature,
      keyId: newKeyId,
      keyVersion: currentKeyData.keyVersion + 1,
      lastRotated: new Date()
    });

    conversation.keyExchange.lastActivity = new Date();

    await conversation.save();

    res.status(200).json({
      success: true,
      message: "Conversation key rotated successfully",
      data: {
        conversationId: conversationId,
        newKeyId: newKeyId,
        newKeyVersion: currentKeyData.keyVersion + 1,
        rotatedAt: new Date(),
        exchangeStatus: conversation.keyExchange.status
      }
    });

  } catch (error) {
    console.error("Rotate conversation key error:", error);
    res.status(500).json({
      success: false,
      message: "Internal server error",
      error: error.message
    });
  }
};