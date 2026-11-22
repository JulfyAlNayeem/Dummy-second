// @ts-nocheck
import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { BASE_URL } from '@/utils/baseUrls';
import { defaultProfileImage, emojiColor } from '@/constant';
import { addMessage, updateMessage, updateMessageReaction, addMessages, removeMessage, useConversation, checkScheduledDeletions } from '@/redux/slices/conversationSlice';
import MessageCards from './MessageCards';
import TypingIndicator from './TypingIndicator';
import ImagePreviewModal from './ImagePreviewModal';
import MessageActionDialog from "../chatroom/MessageActionDialog";
import TextSelectionActions from "../chatroom/TextSelectionActions";
import NoteModal from "../chatroom/NoteModal";
import "../../custom.css";
import 'animate.css';
import ScrollUp from '../Svg/ScrollUp';
import ScrollDown from '../Svg/ScrollDown';
import toast from 'react-hot-toast';
import { selectMessagesByConversationId } from '@/lib/conversationSelectors';
import useInfiniteScroll from '@/lib/useInfiniteScroll';
import { useUserAuth } from '@/context-reducer/UserAuthContext';
import ResponseAllertnessButton from './ResponseAllertnessButton';
import useDynamicHeight from '@/hooks/updateContainerHeight';
import { hasKeys, storePrivateKey, storeUserPublicKey, exchangePublicKey, ensureAllConversationKeysInStorage } from '@/utils/messageEncryptionHelperFuction';
import { generateKeyPair } from '@/utils/messageEncryption';
import '@/utils/debugEncryption'; // Load debug utilities
import { replyMessage } from '@/redux/slices/messagesSlice';

const MessageContainer = ({ messagesContainerRef, participant }: { messagesContainerRef: React.RefObject<any>; participant: any }): JSX.Element => {

  const dispatch = useDispatch();
  const { user, socket }: any = useUserAuth();
  const { conversationId, themeIndex, isGroup }: any = useConversation();
  const messages: any[] = useSelector((state: any) => selectMessagesByConversationId(state, conversationId));
  const [typingUsers, setTypingUsers] = useState<any[]>([]);
  const [previewImage, setPreviewImage] = useState<string | null>(null);
  const [page, setPage] = useState<number>(1);
  const [hasMore, setHasMore] = useState<boolean>(true);
  const [isLoading, setIsLoading] = useState(false);
  const [selectedText, setSelectedText] = useState('');
  const [isEditing, setIsEditing] = useState(false);
  const [showTextActions, setShowTextActions] = useState(false);
  const [textActionPosition, setTextActionPosition] = useState({ x: 0, y: 0 });
  const [showNoteModal, setShowNoteModal] = useState(false);
  const [open, setOpen] = useState(false);
  const [currentMessageId, setCurrentMessageId] = useState(null);
  const [currentMessageText, setCurrentMessageText] = useState('');
  const [activeMessageId, setActiveMessageId] = useState(null);
  const [currentButtonRect, setCurrentButtonRect] = useState(null);
  const buttonRefs = useRef({});

  const fetchMessages = useCallback(async (pageNum, limit = 20) => {
    if (!conversationId || conversationId === 'new' || !user._id) {
      // Silently return if data is not ready yet (normal during initialization)
      return;
    }
    setIsLoading(true);
    try {
      const res = await fetch(
        `${BASE_URL}messages/get-messages/${conversationId}?userId=${user._id}&page=${pageNum}&limit=${limit}`,
        {
          method: "GET",
          credentials: "include", // Cookies are sent automatically
          headers: {
            "Content-Type": "application/json",
          },
        }
      )
      const data = await res.json();

      if (data.messages && data.messages.length > 0) {
        const serverMessages = data.messages.reverse();
        dispatch(addMessages({ conversationId, messages: serverMessages }));
        // console.log(serverMessages)

        setHasMore(data.messages.length === limit);
      } else {
        setHasMore(false);
      }
    } catch (err) {
      console.error('Failed to fetch messages:', err);
      setHasMore(false);
    } finally {
      setIsLoading(false);
    }
  }, [conversationId, user._id, dispatch]);

  // Use the infinite scroll hook
  const { showScrollButton } = useInfiniteScroll({
    messagesContainerRef,
    hasMore,
    isLoading,
    page,
    setPage,
    fetchMessages,
    messages,
    typingUsers,
  });

  useEffect(() => {
    messages.forEach((msg) => {
      if (!buttonRefs.current[msg._id || msg.clientTempId]) {
        buttonRefs.current[msg._id || msg.clientTempId] = React.createRef();
      }
    });
  }, [messages]);

  useEffect(() => {
    setPage(1);
    setHasMore(true);
    if (navigator.onLine) {
      fetchMessages(1);
    }
  }, [conversationId, user._id, dispatch, fetchMessages]);

  useEffect(() => {
    if (!socket || !conversationId || !user?._id) return;

    let messageReadTimeout;

    const emitMessageRead = () => {
      clearTimeout(messageReadTimeout);
      messageReadTimeout = setTimeout(() => {
        const validMessages = messages.filter(
          (msg) =>
            msg &&
            (msg._id || msg.clientTempId) &&
            (msg.text?.trim() || msg.media?.length > 0 || msg.voice || msg.call || msg.img) &&
            !msg.deletedBy?.includes(user._id)
        );
        if (validMessages.length > 0) {
          socket.emit('messageRead', { conversationId, userId: user._id });
        } else {
          console.log(`Skipped messageRead emission for conversation ${conversationId}: no valid messages`);
        }
      }, 1000);
    };

    emitMessageRead();
    const handleMessagesRead = ({ conversationId: receivedConversationId, userId, messageIds }) => {
      if (receivedConversationId === conversationId && userId !== user._id) {
        if (!messageIds || !Array.isArray(messageIds)) {
          console.warn('Invalid messageIds received:', messageIds);
          return;
        }
        messageIds.forEach((messageId) => {
          const existingMessage = messages.find(m => m._id === messageId || m.clientTempId === messageId);
          if (!existingMessage) {
            return;
          }
          const currentReadBy = existingMessage.readBy || [];
          if (currentReadBy.some(entry => entry.user === userId)) {
            return;
          }
          dispatch(updateMessage({
            messageId,
            message: {
              id: messageId,
              status: isGroup ? undefined : 'read',
              readBy: [...currentReadBy, { user: userId, readAt: new Date().toISOString() }],
              text: existingMessage.text,
              media: existingMessage.media,
              voice: existingMessage.voice,
              call: existingMessage.call,
              img: existingMessage.img,
              createdAt: existingMessage.createdAt,
              sender: existingMessage.sender,
              conversationId: existingMessage.conversationId || existingMessage.conversation,
              conversation: existingMessage.conversation
            }
          }));
        });
      }
    };

    const handleMessagesDelivered = ({ conversationId: receivedConversationId, userId, messageIds }) => {
      if (receivedConversationId === conversationId && userId !== user._id) {
        if (!messageIds || !Array.isArray(messageIds)) return;
        messageIds.forEach((messageId) => {
          const existingMessage = messages.find(m => m._id === messageId || m.clientTempId === messageId);
          if (!existingMessage || existingMessage.status === 'read') return;
          dispatch(updateMessage({
            messageId,
            message: {
              id: messageId,
              status: isGroup ? undefined : 'delivered',
              text: existingMessage.text,
              media: existingMessage.media,
              voice: existingMessage.voice,
              call: existingMessage.call,
              img: existingMessage.img,
              createdAt: existingMessage.createdAt,
              sender: existingMessage.sender,
              conversationId: existingMessage.conversationId || existingMessage.conversation,
              conversation: existingMessage.conversation
            }
          }));
        });
      }
    };

    const handleMessageReadError = ({ message }) => {
      console.warn(message);
    };

    socket.on('messagesRead', handleMessagesRead);
    socket.on('messagesDelivered', handleMessagesDelivered);
    socket.on('messageReadError', handleMessageReadError);

    return () => {
      clearTimeout(messageReadTimeout);
      socket.off('messagesRead', handleMessagesRead);
      socket.off('messagesDelivered', handleMessagesDelivered);
      socket.off('messageReadError', handleMessageReadError);
    };
  }, [socket, conversationId, user?._id, dispatch, isGroup, messages]);

  // Note: Global message reception is now handled by GlobalMessageHandler component
  // This component only handles conversation-specific events like typing, reactions, etc.

  useEffect(() => {
    if (!socket || !conversationId || conversationId === 'new' || !user || !user._id) {
      // Silently return if dependencies are not ready yet (normal during initialization)
      return;
    }

    // Join conversation room - triggers auto-attendance for classroom conversations
    socket.emit('joinRoom', conversationId);
    
    // Notify server that this conversation is focused (for read receipts optimization)
    socket.emit('focusConversation', conversationId);

    // Only handle typing indicator locally - messages are handled by GlobalMessageHandler
    const handleTyping = ({ userId, isTyping }) => {
      if (!userId || userId === user._id || isGroup) return;
      setTypingUsers((prev) => {
        if (isTyping && !prev.includes(userId)) return [userId];
        return prev.filter((id) => id !== userId);
      });
    };

    // Handle message send errors for this conversation
    const handleSendError = ({ clientTempId, message: errorMsg }) => {
      console.error('Message send error:', { clientTempId, error: errorMsg });
      const existingMessage = messages.find(m => m.clientTempId === clientTempId);
      if (existingMessage) {
        dispatch(updateMessage({
          messageId: existingMessage._id || existingMessage.clientTempId,
          message: { ...existingMessage, status: 'fail' }
        }));
        toast.error(`Failed to send message: ${errorMsg}`);
      }
    };

    // Handle reply message events for this conversation
    const handleReplyReceive = (message) => {
      const senderId = typeof message.sender === 'object' ? message.sender?._id : message.sender;
      if (senderId === user._id) return;
      if (message.conversation === conversationId) {
        dispatch(addMessage({
          ...message,
          conversation: conversationId,
          readBy: message.readBy || [],
          status: message.status || 'sent'
        }));
      }
    };

    // Handle reaction updates for this conversation
    const handleReactionUpdate = ({ messageId, reactions }) => {
      dispatch(updateMessageReaction({
        conversationId,
        messageId,
        reactions
      }));
    };

    socket.on('typing', handleTyping);
    socket.on('sendMessageError', handleSendError);
    socket.on('replyReceiveMessage', handleReplyReceive);
    socket.on('reactionUpdate', handleReactionUpdate);

    return () => {
      // Unfocus conversation when leaving
      socket.emit('unfocusConversation');
      socket.off('typing', handleTyping);
      socket.off('sendMessageError', handleSendError);
      socket.off('replyReceiveMessage', handleReplyReceive);
      socket.off('reactionUpdate', handleReactionUpdate);
    };
  }, [socket, conversationId, isGroup, dispatch, user?._id, messages]);

  useEffect(() => {
    const interval = setInterval(() => {
      dispatch(checkScheduledDeletions());
    }, 60000); // Check every 5 minute

    return () => clearInterval(interval); // Cleanup on unmount
  }, [dispatch]);

  // Auto-generate keys if missing and fetch other participants' keys
  useEffect(() => {
    const checkAndGenerateKeys = async () => {
      if (conversationId && conversationId !== 'new' && user && user._id) {
        console.log('🔑 Key check started for:', { conversationId, userId: user._id });
        
        // First, ensure our own keys exist
        const userKeyExists = hasKeys(conversationId, user._id);
        console.log('🔍 Key existence check:', { userKeyExists, conversationId, userId: user._id });
        
        if (!userKeyExists) {
          console.log('⚠️ No keys found for current user, generating NEW keys...');
          try {
            const { publicKey, privateKeyId, publicKeyForBackend, identityPublicKey, keySignature } =
              await generateKeyPair(conversationId, user._id);
            storePrivateKey(conversationId, user._id, privateKeyId);
            storeUserPublicKey(conversationId, user._id, publicKey);
            console.log('📤 Sending new public key to backend...');
            await exchangePublicKey(
              conversationId,
              publicKeyForBackend,
              identityPublicKey,
              keySignature
            );
            console.log('✅ Keys generated, stored locally, and public key sent to backend');
          } catch (error) {
            console.error('❌ Auto key generation failed:', error);
          }
        } else {
          console.log('✅ Current user keys already exist - no generation needed');
        }

        // Then, ensure all other participants' public keys are cached
        if (participant && Array.isArray(participant)) {
          const otherParticipantIds = participant
            .filter(p => p._id !== user._id)
            .map(p => p._id);

          if (otherParticipantIds.length > 0) {
            console.log('🔄 Force-refreshing participant keys from server:', otherParticipantIds);
            try {
              // CRITICAL: Clear cached keys first to force fetch from server
              // This ensures we always encrypt with recipient's CURRENT public key
              otherParticipantIds.forEach(participantId => {
                const key = `otherUser_publicKey_${conversationId}_${participantId}`;
                localStorage.removeItem(key);
                console.log(`🗑️ Cleared stale cached key: ${key}`);
              });
              
              // Now fetch fresh keys from server
              const results = await ensureAllConversationKeysInStorage(conversationId, otherParticipantIds, user._id);
              const successful = results.filter(r => r.success).length;
              const failed = results.filter(r => !r.success).length;
              console.log(`✅ Key refresh complete: ${successful} successful, ${failed} failed`);
            } catch (error) {
              console.error('Failed to refresh participant keys:', error);
            }
          }
        }
      }
    };

    checkAndGenerateKeys();
  }, [conversationId, user, participant]);

  const handleImageClick = (index, images) => {
    const imageUrl = images[index].img;
    setPreviewImage(imageUrl);
  };

  const handleEditSave = (msgId, newText) => {
    console.log(`Editing message ${msgId}: ${newText}`);
    setIsEditing(false);
  };

  const handleEditCancel = () => {
    setIsEditing(false);
  };

  const handleReply = (msgId?: string, _text?: string, _senderName?: string) => {
    // Find the full message object so we can pass messageType and media to replyMessage
    const id = msgId || currentMessageId;
    const fullMsg = messages.find((m: any) => (m._id || m.clientTempId) === id);
    dispatch(replyMessage({
      messageId: id,
      text: fullMsg?.text || fullMsg?.plainText || _text || '',
      messageType: fullMsg?.messageType || 'text',
      media: fullMsg?.media || [],
    }));
  };

  const handleNote = (msgId, selectedText) => {
    setCurrentMessageId(msgId);
    setSelectedText(selectedText);
    setShowNoteModal(true);
  };

  const handleQuote = (msgId, text) => {
    console.log(`Quoting message ${msgId}: ${text}`);
  };

  const handleSaveNote = (title, description) => {
    setShowNoteModal(false);
    setSelectedText('');
  };

  const openDialog = (messageId, messageText, buttonRect) => {
    setCurrentMessageId(messageId);
    setCurrentMessageText(messageText);
    setCurrentButtonRect(buttonRect);
    setOpen(true);
  };

  const handleContainerClick = (e) => {
    if (!e.target.closest('.avatar-container')) {
      setActiveMessageId(null);
    }
  };

  const toggleActiveMessageId = useCallback((messageId) => {
    setActiveMessageId((prevId) => (prevId === messageId ? null : messageId));
  }, []);

  const getSeenByNames = (readBy) => {
    if (!readBy || !Array.isArray(readBy) || readBy.length === 0) return '';
    const names = readBy
      .map((entry) => {
        const participantData = Array.isArray(participant)
          ? participant.find((p) => p._id === entry.user) || { name: 'Unknown' }
          : { name: 'Unknown' };
        return participantData.name;
      })
      .filter((name) => name !== user.name);

    return names.length > 0 ? `Seen by ${names.join(', ')}` : '';
  };

  const retryMessage = (tempMessageId) => {
    const message = messages.find((msg) => msg.clientTempId === tempMessageId);
    if (!message) return;
    console.log('Retrying message send:', { tempMessageId, conversationId });
    dispatch(updateMessage({
      messageId: tempMessageId,
      message: { ...message, status: 'sending' }
    }));
    socket.emit('sendMessage', {
      conversationId,
      sender: user._id,
      receiver: message.receiver,
      text: message.text,
      media: message.media,
      voice: message.voice,
      call: message.call,
      img: message.img,
      clientTempId: tempMessageId,
    });
  };



  return (
    <div
      className="relative p-4 space-y-4 overflow-y-auto flex-1"
      onClick={handleContainerClick}
      ref={messagesContainerRef}
    >
      <div>
        {isLoading && (
          <div
            className="message-loader-container"
            style={{ '--loader-color': emojiColor[themeIndex] || emojiColor[0] } as React.CSSProperties}
            aria-label="Loading messages"
            role="status"
          >
            <div className="message-loader">
              <span className="message-loader__ring" />
              <span className="message-loader__ring" />
            </div>
          </div>
        )}
        {messages
          .filter((msg) => {
            const isValid =
              msg &&
              (msg._id || msg.clientTempId) &&
              (msg.status === 'fail' ||
                (msg.text?.trim() || msg.media?.length > 0 || msg.voice || msg.call || msg.img)) &&
              !msg.deletedBy?.includes(user._id);
            if (!isValid) {
              console.warn('Skipping rendering invalid message:', msg);
            }
            return isValid;
          })
          .map((msg, index) => {
            const senderId = typeof msg.sender === "object" && msg.sender._id ? msg.sender._id : msg.sender;
            const isOwnMessage = String(senderId) === String(user._id);
            const sender = isOwnMessage
              ? user
              : Array.isArray(participant)
                ? (participant.find((p) => p._id === senderId) || { name: 'Unknown', image: defaultProfileImage })
                : { name: 'Unknown', image: defaultProfileImage };

            return (
              <div
                key={msg._id || msg.clientTempId || `msg-${index}`}
                className={`flex mb-0.5 w-full relative ${isOwnMessage ? "items-end justify-end" : "items-start justify-start"} mt-10 animate__animated animate__fadeInUp animate__faster`}
              >
                <MessageCards
                  key={msg._id || msg.clientTempId || `card-${index}`}
                  msg={msg}
                  isOwnMessage={isOwnMessage}
                  themeIndex={themeIndex}
                  onImageClick={(index, images) => handleImageClick(index, images)}
                  buttonRef={buttonRefs.current[msg._id || msg.clientTempId]}
                  openDialog={(messageId, messageText, buttonRect) => openDialog(messageId, messageText, buttonRect)}
                  retryMessage={() => retryMessage(msg.clientTempId)}
                  removeMessage={(conversationId, messageId) => dispatch(removeMessage({ conversationId, messageId }))}
                  activeMessageId={activeMessageId}
                  setActiveMessageId={setActiveMessageId}
                  isEditing={isEditing}
                  currentMessageId={currentMessageId}
                  handleEditSave={handleEditSave}
                  handleEditCancel={handleEditCancel}
                  toggleActiveMessageId={toggleActiveMessageId}
                  sender={sender}
                  getSeenByNames={getSeenByNames}
                  conversationId={conversationId}
                />
              </div>
            );
          })}
        <TypingIndicator typingUsers={typingUsers} user={user} participant={participant} />
        <ImagePreviewModal
          previewImage={previewImage}
          setPreviewImage={setPreviewImage}
          conversationId={conversationId}
          user={user}
        />
        {showTextActions && (
          <TextSelectionActions
            position={textActionPosition}
            onReply={() => handleReply(currentMessageId, selectedText)}
            onAddNote={() => handleNote(currentMessageId, selectedText)}
            onClose={() => setShowTextActions(false)}
          />
        )}
        <NoteModal
          open={showNoteModal}
          selectedText={selectedText}
          classId={conversationId}
          messageId={currentMessageId}
          onSave={handleSaveNote}
          onClose={() => setShowNoteModal(false)}
        />
        <MessageActionDialog
          open={open}
          handleClose={() => {
            setOpen(false);
            setCurrentMessageId(null);
            setCurrentMessageText('');
            setCurrentButtonRect(null); // Clear buttonRect when closing
          }}
          userMessages={currentMessageText}
          messageId={currentMessageId}
          textRef={buttonRefs.current[currentMessageId] || null}
          selectedText={selectedText}
          onReply={handleReply}
          onEdit={handleEditSave}
          onNote={handleNote}
          onQuote={handleQuote}
          buttonRect={currentButtonRect} // Pass the stored buttonRect
          themeIndex={themeIndex}
        />
      </div>
      <div
        className={`${showScrollButton ? "bottom-20 opacity-100" : "-bottom-10 opacity-0"
          } flex flex-col cursor-pointer fixed right-6 transition-all duration-700`}
      >
        <ScrollUp messagesContainerRef={messagesContainerRef} />
        <ScrollDown messagesContainerRef={messagesContainerRef} />
      </div>
      <ResponseAllertnessButton messagesContainerRef={messagesContainerRef} />
    </div>
  );
};

export default MessageContainer;